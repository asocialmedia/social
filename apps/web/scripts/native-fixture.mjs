import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";

export async function verifyNative(page, binary, verifyCommand, relay) {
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
    const deviceId = await readLine();
    const thumbprint = await readLine();
    const token = await readLine();
    const verified = await verifyCommand(token, "native", "interop");
    assert.equal(verified?.proof.device, deviceId);
    assert.equal(verified.proof.key, thumbprint);
    assert.deepEqual(verified.command, { op: "enroll", fingerprint });
    assert.equal(await verifyCommand(token, "other", "interop"), null);
    assert.equal(await verifyCommand(token, "native", "other"), null);
    if (relay) {
      const enrolled = await relay.signed("native", "interop", verified);
      assert.equal(enrolled.status, 200);
      const replay = await relay.signed("native", "interop", verified);
      assert.equal(replay.status, 409);
    }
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
        window.nativeDevice = device;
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
    child.stdin.write(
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
    const nativeId = await readLine();
    const packet = await readLine();
    const group = await page.evaluate(
      async ({ nativeId: peerId, packet: serialized }) => {
        const { groupDevice, packageFingerprint, browserClient } =
          await import("/group.js");
        const uuid = crypto.randomUUID();
        let welcome;
        const manager = await groupDevice(window.nativeDevice, uuid, 1n, {
          async sendCommitBundle(bundle) {
            welcome = await bundle.welcome.serialize();
          },
          prepareForTransport() {
            throw new Error("Unexpected history");
          },
        });
        window.nativeManager = manager;
        const room = await manager.room("native-den");
        await room.create();
        const key = Uint8Array.fromBase64(serialized);
        await room.add([key], [await packageFingerprint(key)]);
        const native = await browserClient(peerId);
        await room.validate([manager.clientId, native]);
        const encrypted = await room.send(Uint8Array.of(44, 5));
        window.receiveGroup = async (encoded) => {
          const ciphertext = Uint8Array.fromBase64(encoded);
          let groupBytes;
          const open = (sender) =>
            room.read(ciphertext, sender, (_ctx, bytes) => {
              groupBytes = [...bytes];
              return Promise.resolve();
            });
          if (
            await open(manager.clientId)
              .then(() => true)
              .catch(() => false)
          ) {
            throw new Error("Accepted wrong sender");
          }
          await open(native);
          if (
            await open(native)
              .then(() => true)
              .catch(() => false)
          ) {
            throw new Error("Accepted replay");
          }
          return groupBytes;
        };
        return {
          uuid,
          welcome: welcome.toBase64(),
          body: encrypted.toBase64(),
        };
      },
      { nativeId, packet }
    );
    child.stdin.write([group.uuid, group.welcome, group.body, ""].join("\n"));
    const groupReply = await readLine();
    assert.deepEqual(
      await page.evaluate((data) => window.receiveGroup(data), groupReply),
      [51, 6]
    );
    const key = await page.evaluate(async () => {
      const { issuePrekey } = await import("/direct.js");
      const bundle = await issuePrekey(window.nativeDevice);
      return bundle.pkb.toHex();
    });
    child.stdin.write(`${key}\n`);
    const { batch } = JSON.parse(await readLine());
    const response = await page.evaluate(
      async ({ peer, body }) => {
        const { directSession } = await import("/direct.js");
        const session = directSession(window.nativeDevice, "mobile-dm", peer);
        const decoded = await session.receive(Uint8Array.fromHex(body));
        const message = JSON.parse(new TextDecoder().decode(decoded));
        const bytes = new TextEncoder().encode(
          JSON.stringify({
            format: "asm-direct-text-v1",
            id: "two",
            sender: "browser",
            senderDevice: "web",
            text: "from Chromium",
          })
        );
        const envelope = await session.send(bytes);
        return { message, packet: envelope.toHex() };
      },
      { peer: fingerprint, body: batch.packets[0].ciphertext }
    );
    assert.deepEqual(response.message, {
      format: "asm-direct-text-v1",
      id: "one",
      sender: "native",
      senderDevice: deviceId,
      text: "from Android",
    });
    child.stdin.write(`${response.packet}\n`);
    const parts = await page.evaluate(async () => {
      const { prepareAttachment } = await import("/attachment.js");
      const sealed = await prepareAttachment(
        new Blob([new Uint8Array(65_537).fill(81)]),
        new Blob([Uint8Array.of(1, 2, 3)])
      );
      return [
        sealed.descriptor,
        new Uint8Array(await sealed.file.arrayBuffer()).toBase64(),
        new Uint8Array(await sealed.thumbnail.arrayBuffer()).toBase64(),
      ];
    });
    child.stdin.write([...parts, ""].join("\n"));
    const attachment = [await readLine(), await readLine(), await readLine()];
    const result = await page.evaluate(async ([descriptor, file, preview]) => {
      const { openAttachment } = await import("/attachment.js");
      const open = async (kind, bytes) => {
        const value = await openAttachment(
          new TextEncoder().encode(descriptor),
          kind,
          new Blob([Uint8Array.fromBase64(bytes)])
        );
        return new Uint8Array(await value.arrayBuffer());
      };
      const body = await open("file", file);
      return [
        body.length,
        body.every((value) => value === 81),
        ...(await open("thumbnail", preview)),
      ];
    }, attachment);
    assert.deepEqual(result, [65_537, true, 1, 2, 3]);
    console.log(
      "Browser and native Rust age files and previews verified in both directions"
    );
    const setup = await page.evaluate(
      async ({ owner, member }) => {
        const { groupRoom } = await import("/roster.js");
        const { browserClient, packageFingerprint } = await import("/group.js");
        const roster = {
          format: "asm-den-mls-v1",
          id: crypto.randomUUID(),
          version: 2,
          owner: "native",
          members: [
            { user: "native", device: owner },
            { user: "browser", device: member },
          ],
        };
        const manager = window.nativeManager;
        const offered = await manager.issuePackage();
        const room = await manager.room(await groupRoom("interop", roster));
        const sender = await browserClient(owner);
        window.openOwnedDen = async (welcome, command) => {
          const bytes = Uint8Array.fromBase64(welcome.bytes, {
            alphabet: "base64url",
          });
          if ((await packageFingerprint(bytes)) !== welcome.fingerprint) {
            throw new Error("Wrong invitation");
          }
          await room.join(bytes, welcome.fingerprint, [
            sender,
            manager.clientId,
          ]);
          let plaintext;
          await room.read(
            Uint8Array.fromHex(command.packets[0].ciphertext),
            sender,
            (_ctx, content) => {
              plaintext = JSON.parse(new TextDecoder().decode(content));
              return Promise.resolve();
            }
          );
          if (
            plaintext.text !== "native owner" ||
            plaintext.id !== command.id
          ) {
            throw new Error("Wrong Den message");
          }
          const id = crypto.randomUUID();
          const ciphertext = await room.send(
            new TextEncoder().encode(
              JSON.stringify({
                format: "asm-den-text-v1",
                id,
                text: "browser member",
              })
            )
          );
          return {
            sender: "browser",
            senderDevice: member,
            seq: 2,
            ciphertext: ciphertext.toHex(),
            id,
          };
        };
        return {
          roster,
          offer: {
            bytes: offered.bytes.toBase64({
              alphabet: "base64url",
              omitPadding: true,
            }),
            fingerprint: offered.fingerprint,
          },
        };
      },
      { owner: deviceId, member: group.uuid }
    );
    child.stdin.write(
      [JSON.stringify(setup.roster), JSON.stringify(setup.offer), ""].join("\n")
    );
    const welcome = JSON.parse(await readLine());
    const signed = await verifyCommand(await readLine(), "native", "interop");
    assert.deepEqual(signed?.group, setup.roster);
    const denReply = await page.evaluate(
      ({ invitation, command }) => window.openOwnedDen(invitation, command),
      { invitation: welcome, command: signed.command }
    );
    child.stdin.write(`${JSON.stringify(denReply)}\n`);
    const nativeRecipient = await readLine();
    const archive = await page.evaluate(async (recipient) => {
      const { encryptedHistory, createArchiveReceiver } =
        await import("/archive-fixture.js");
      const receiver = await createArchiveReceiver();
      window.receiveNativeHistory = (data) =>
        receiver.view(new Blob([Uint8Array.fromBase64(data)]));
      const stream = await encryptedHistory(
        {
          latest: () => [
            {
              room: "archive",
              sender: "browser",
              text: "transfer only",
              id: "browser-message",
              sequence: 3,
            },
          ],
        },
        "archive",
        recipient
      );
      const bytes = await new Response(stream).arrayBuffer();
      return {
        encrypted: new Uint8Array(bytes).toBase64(),
        recipient: receiver.recipient,
      };
    }, nativeRecipient);
    child.stdin.end([archive.encrypted, archive.recipient, ""].join("\n"));
    const transferred = await page.evaluate(
      (data) => window.receiveNativeHistory(data),
      await readLine()
    );
    assert.deepEqual(
      transferred.map((line) => line.text),
      ["browser member", "native owner"]
    );
    console.log(
      "Android and Chromium read-only archive transfer passed in both directions"
    );
    const [code] = await exit;
    assert.equal(code, 0);
    console.log(
      "Chromium and JVM Proteus and MLS interoperability, sender checks and replay rejection passed"
    );
  } finally {
    child.kill();
  }
}
