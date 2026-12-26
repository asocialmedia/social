import { z } from "zod";

import { recoverDirect } from "./checkpoint";
import { directSession, issuePrekey } from "./direct";
import { currentBrowser } from "./enrollment";
import { attachmentInfo } from "./file-transfer";
import type { LocalLine } from "./history";
import { searchHistory } from "./search";

const identifier = z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/u);
const verification = z.strictObject({
  format: z.literal("asm-verify-direct-v1"),
  room: identifier,
  owner: identifier,
  peer: identifier,
  device: identifier,
  fingerprint: z.string().regex(/^[a-f0-9]{64}$/u),
  key: z.string().regex(/^[a-zA-Z0-9_-]{43}$/u),
});
type Pin = z.infer<typeof verification>;
const message = z.strictObject({
  format: z.literal("asm-direct-text-v1"),
  sender: identifier,
  senderDevice: identifier,
  id: identifier,
  text: z.string().min(1).max(16_384),
  attachment: attachmentInfo.optional(),
});

export function decode(hex: string) {
  return Uint8Array.from(hex.match(/../gu) ?? [], (pair) =>
    Number.parseInt(pair, 16)
  );
}

export class ChangedDeviceError extends Error {
  constructor() {
    super("Verify this device again before exchanging messages");
    this.name = "ChangedDeviceError";
  }
}

export async function privateThread(actor: string, peer: string, room: string) {
  const browser = await currentBrowser(actor);
  if (!browser.delivery || actor === peer) {
    throw new Error("Private delivery unavailable");
  }
  const client = browser.delivery(room);
  const { history, device, id } = browser;
  const local = JSON.parse(await client.pairingCode());
  const code = JSON.stringify(
    verification.parse({ ...local, format: "asm-verify-direct-v1", room, peer })
  );
  const storage = JSON.stringify(["asm-direct-pin-v1", actor, id, room, peer]);
  function saved() {
    const raw = localStorage.getItem(storage);
    return raw ? verification.parse(JSON.parse(raw)) : null;
  }
  async function check(pin: Pin | null) {
    if (!pin || pin.owner !== peer || pin.peer !== actor || pin.room !== room) {
      throw new ChangedDeviceError();
    }
    const { devices } = await client.devices(peer);
    if (
      !devices.some(
        (entry) =>
          entry.device === pin.device &&
          entry.key === pin.key &&
          entry.fingerprint === pin.fingerprint
      )
    ) {
      throw new ChangedDeviceError();
    }
    return pin;
  }
  async function verify(other: string) {
    if (other.length > 1024) {
      throw new ChangedDeviceError();
    }
    const pin = await check(verification.parse(JSON.parse(other)));
    const session = directSession(device, room, pin.fingerprint);
    if (!(await session.established())) {
      const { pkb } = await issuePrekey(device);
      await client.publish(
        Array.from(pkb, (byte) => byte.toString(16).padStart(2, "0")).join("")
      );
    }
    localStorage.setItem(storage, JSON.stringify(pin));
  }
  const { upload, ...actions } = threadActions(client, history, room);
  async function sync(pin: Pin) {
    await recoverDirect(device, room, client.append, history);
    const session = directSession(device, room, pin.fingerprint);
    const existing = await history.latest(room);
    const page = await client.read(existing.at(-1)?.sequence ?? 0);
    for (const item of page.items) {
      if (item.sender !== peer || item.senderDevice !== pin.device) {
        throw new ChangedDeviceError();
      }
      // oxlint-disable-next-line no-await-in-loop -- Ratchet updates and checkpoints commit in delivery order.
      await session.receive(decode(item.ciphertext), (plaintext) => {
        const payload = message.parse(
          JSON.parse(
            new TextDecoder("utf-8", { fatal: true }).decode(plaintext)
          )
        );
        if (
          payload.sender !== peer ||
          payload.senderDevice !== pin.device ||
          payload.id !== item.id
        ) {
          throw new ChangedDeviceError();
        }
        return history.seal({
          room,
          sequence: item.seq,
          peerFingerprint: pin.fingerprint,
          id: item.id,
          sender: peer,
          senderDevice: pin.device,
          text: payload.text,
          attachment: payload.attachment,
        });
      });
      // oxlint-disable-next-line no-await-in-loop -- Persist each received line before advancing the next session.
      await recoverDirect(device, room, client.append, history);
    }
    return {
      head: page.head,
      more: page.more,
      lines: await history.latest(room),
    };
  }
  return {
    code,
    verify,
    ...actions,
    pinned: () => saved() !== null,
    refresh: async () => sync(await check(saved())),
    async send(text: string, file?: File) {
      const pin = await check(saved());
      const messageId = crypto.randomUUID();
      const attachment = file ? await upload(file, messageId) : undefined;
      const page = await sync(pin);
      if (page.more) {
        throw new Error("Read pending messages before sending");
      }
      const session = directSession(device, room, pin.fingerprint);
      const payload = message.parse({
        format: "asm-direct-text-v1",
        sender: actor,
        senderDevice: id,
        id: messageId,
        text: text.trim() ? text : file?.name,
        attachment,
      });
      let prekey: Uint8Array | undefined;
      if (!(await session.established())) {
        const claimed = await client.claim(peer, pin.device, payload.id);
        prekey = decode(claimed.prekey);
      }
      const copy = await history.seal({
        room,
        sequence: page.head + 1,
        id: payload.id,
        sender: actor,
        senderDevice: id,
        peerFingerprint: pin.fingerprint,
        text: payload.text,
        attachment,
      });
      await session.stage(
        new TextEncoder().encode(JSON.stringify(payload)),
        {
          recipient: peer,
          device: pin.device,
          id: payload.id,
          expected: page.head,
          copy,
          files: attachment?.sizes,
        },
        prekey
      );
      await recoverDirect(device, room, client.append, history);
      return history.latest(room);
    },
  };
}

export function threadActions(
  client: ReturnType<ReturnType<typeof import("./delivery").deliveryClient>>,
  history: import("./history").LocalHistory,
  room: string
) {
  async function upload(file: File, messageId: string) {
    const { prepareUpload } = await import("./attachment");
    const prepared = await prepareUpload(file);
    const metadata = attachmentInfo.parse({
      name: file.name,
      sizes: {
        file: prepared.file.size,
        thumbnail: prepared.thumbnail?.size ?? 0,
      },
      descriptor: prepared.descriptor,
    });
    await client.upload(messageId, "file", prepared.file);
    if (prepared.thumbnail) {
      await client.upload(messageId, "thumbnail", prepared.thumbnail);
    }
    return metadata;
  }
  return {
    upload,
    search: (query: string, signal: AbortSignal, before?: number) =>
      searchHistory(history, room, query, signal, before),
    archive: async (recipient: string) => {
      const { encryptedHistory } = await import("./archive");
      return encryptedHistory(history, room, recipient);
    },
    async download(line: LocalLine, part: "file" | "thumbnail") {
      if (line.room !== room || !line.attachment) {
        throw new Error("Missing file");
      }
      const { openAttachment } = await import("./attachment");
      const blob = await client.download(
        line.sequence,
        part,
        line.attachment.sizes
      );
      return openAttachment(
        new TextEncoder().encode(line.attachment.descriptor),
        part,
        blob
      );
    },
  };
}
