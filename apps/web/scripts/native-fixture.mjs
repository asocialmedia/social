import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";

export async function verifyNative(page, binary) {
  const child = spawn(binary, [], { stdio: ["pipe", "pipe", "inherit"] });
  const exit = once(child, "exit");
  const lines = createInterface({ input: child.stdout })[
    Symbol.asyncIterator
  ]();
  const readLine = async () => {
    const line = await lines.next();
    assert.equal(line.done, false);
    return line.value;
  };
  try {
    const fingerprint = await readLine();
    const prekey = await readLine();
    const outgoing = await page.evaluate(
      async ({ peer, bundle }) => {
        const { openDevice } = await import("/device.js");
        const { directSession, issuePrekey } = await import("/direct.js");
        const device = await openDevice(
          "native-interop",
          crypto.getRandomValues(new Uint8Array(32)),
          () => {
            throw new Error("Worker failed");
          }
        );
        const session = directSession(device, "interop", peer);
        const envelope = await session.send(
          Uint8Array.of(23, 4),
          Uint8Array.fromBase64(bundle)
        );
        window.openNativeReply = async (value) => [
          ...(await session.receive(Uint8Array.fromBase64(value))),
        ];
        const initiated = directSession(device, "native-first", peer);
        const key = await issuePrekey(device);
        window.openNativeFirst = async (value) => [
          ...(await initiated.receive(Uint8Array.fromBase64(value))),
        ];
        return {
          fingerprint: device.fingerprint,
          body: envelope.toBase64(),
          prekey: key.pkb.toBase64(),
        };
      },
      { peer: fingerprint, bundle: prekey }
    );
    child.stdin.end(
      `${outgoing.fingerprint}\n${outgoing.body}\n${outgoing.prekey}\n`
    );
    const reply = await readLine();
    const opened = await page.evaluate(
      (value) => window.openNativeReply(value),
      reply
    );
    assert.deepEqual(opened, [31, 7]);
    const first = await readLine();
    const received = await page.evaluate(
      (value) => window.openNativeFirst(value),
      first
    );
    assert.deepEqual(received, [42]);
    const [code] = await exit;
    assert.equal(code, 0);
    console.log("Chromium and JVM Proteus interoperability passed");
  } finally {
    child.kill();
  }
}
