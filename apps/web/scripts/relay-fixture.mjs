import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

export async function startRelay(binary) {
  const directory = await mkdtemp(path.join(tmpdir(), "asm-delivery-"));
  const token = randomBytes(32).toString("hex");
  const child = spawn(binary, [], {
    env: {
      ASM_RELAY_TOKEN: token,
      ASM_RELAY_DB: path.join(directory, "test.sqlite"),
      ASM_RELAY_PORT: "0",
    },
    stdio: ["ignore", "pipe", "inherit"],
  });
  const exit = once(child, "exit");
  async function close() {
    child.kill();
    await exit;
    await rm(directory, { recursive: true, force: true });
  }
  try {
    const [line] = await Promise.race([once(child.stdout, "data"), exit]);
    const url = `http://${String(line).trim()}/v1`;
    assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/v1$/u);
    const denied = await fetch(url, { method: "POST" });
    assert.equal(denied.status, 401);
    const forward = async (room, actor, command) => {
      const response = await fetch(url, {
        method: "POST",
        headers: { authorization: `Bearer ${token}` },
        body: JSON.stringify({
          room,
          actor,
          command,
          proof: {
            key: actor,
            device: "browser",
            nonce: randomBytes(16).toString("hex"),
          },
        }),
      });
      assert.equal(response.status, 200);
      return response.json();
    };
    const enrolled = new Set();
    const enroll = async (room, actor) => {
      if (!enrolled.has(actor)) {
        await forward(room, actor, {
          op: "enroll",
          fingerprint: randomBytes(32).toString("hex"),
        });
        enrolled.add(actor);
      }
    };
    const send = async (room, actor, command) => {
      await enroll(room, actor);
      return forward(room, actor, command);
    };
    return {
      close,
      async signed(actor, room, verified) {
        const response = await fetch(url, {
          method: "POST",
          headers: { authorization: `Bearer ${token}` },
          body: JSON.stringify({ room, actor, ...verified }),
        });
        return {
          status: response.status,
          body: await response.text(),
          contentType: "application/json",
        };
      },
      async prekey(bytes) {
        await send("room", "bob", {
          op: "publish",
          device: "browser",
          prekey: Buffer.from(bytes).toString("hex"),
        });
        const claimed = await send("room", "alice", {
          op: "claim",
          owner: "bob",
          device: "browser",
          id: "initial",
        });
        return [...Buffer.from(claimed.prekey, "hex")];
      },
      async deliver(room, expected, sender, recipients, bytes) {
        await Promise.all(
          recipients.map((recipient) => enroll(room, recipient))
        );
        const ciphertext = Buffer.from(bytes).toString("hex");
        const command = {
          op: "append",
          expected,
          id: String(expected),
          packets: recipients.map((recipient) => ({
            recipient,
            device: "browser",
            ciphertext,
          })),
        };
        const { seq } = await send(room, sender, command);
        assert.equal(seq, expected + 1);
        assert.deepEqual(await send(room, sender, command), { seq });
        const read = { op: "read", after: expected, device: "browser" };
        const stranger = await send(room, "stranger", read);
        assert.deepEqual(stranger.items, []);
        return Promise.all(
          recipients.map(async (recipient) => {
            const { items } = await send(room, recipient, read);
            assert.equal(items.length, 1);
            assert.equal(items[0].sender, sender);
            return [...Buffer.from(items[0].ciphertext, "hex")];
          })
        );
      },
    };
  } catch (error) {
    await close();
    throw error;
  }
}
