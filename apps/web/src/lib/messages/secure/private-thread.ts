import { z } from "zod";

import { recoverDirect } from "./checkpoint";
import { directSession, issuePrekey, stageDirect } from "./direct";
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
  let raw = await history.readBinding(storage);
  function saved() {
    if (!raw) {
      return [];
    }
    const value: unknown = JSON.parse(raw);
    return verification
      .array()
      .min(1)
      .max(31)
      .parse(Array.isArray(value) ? value : [value]);
  }
  async function check(pins: Pin[]) {
    if (
      !pins.some((pin) => pin.owner === peer) ||
      new Set(pins.map((pin) => pin.fingerprint)).size !== pins.length ||
      pins.some(
        (pin) =>
          pin.room !== room ||
          !(
            (pin.owner === peer && pin.peer === actor) ||
            (pin.owner === actor && pin.peer === peer && pin.device !== id)
          )
      )
    ) {
      throw new ChangedDeviceError();
    }
    const owners = [...new Set(pins.map((pin) => pin.owner))];
    await Promise.all(
      owners.map(async (owner) => {
        const { devices } = await client.devices(owner);
        for (const pin of pins.filter((entry) => entry.owner === owner)) {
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
        }
      })
    );
    return pins;
  }
  async function checkedPins() {
    if (raw !== (await history.readBinding(storage))) {
      throw new ChangedDeviceError();
    }
    return check(saved());
  }
  async function verify(other: string) {
    if (other.length > 31_744) {
      throw new ChangedDeviceError();
    }
    const pins = await check(
      verification
        .array()
        .min(1)
        .max(31)
        .parse(other.split(/\r?\n/u).map((line) => JSON.parse(line)))
    );
    for (const pin of pins) {
      const session = directSession(device, room, pin.fingerprint);
      // oxlint-disable-next-line no-await-in-loop -- Serialize prekey generation in this device store.
      if (!(await session.established())) {
        // oxlint-disable-next-line no-await-in-loop -- Serialize prekey generation in this device store.
        const { pkb } = await issuePrekey(device);
        // oxlint-disable-next-line no-await-in-loop -- Stop publishing after the first failure.
        await client.publish(
          Array.from(pkb, (byte) => byte.toString(16).padStart(2, "0")).join("")
        );
      }
    }
    const next = JSON.stringify(pins.length === 1 ? pins[0] : pins);
    await history.saveBinding(storage, next);
    raw = next;
  }
  const { upload, ...actions } = threadActions(client, history, room);
  async function sync(pins: Pin[]) {
    await recoverDirect(device, room, client.append, history);
    const existing = await history.latest(room);
    const page = await client.read(existing.at(-1)?.sequence ?? 0);
    for (const item of page.items) {
      const pin = pins.find(
        (entry) =>
          entry.owner === item.sender && entry.device === item.senderDevice
      );
      if (!pin) {
        throw new ChangedDeviceError();
      }
      const session = directSession(device, room, pin.fingerprint);
      // oxlint-disable-next-line no-await-in-loop -- Ratchet updates and checkpoints commit in delivery order.
      await session.receive(decode(item.ciphertext), (plaintext) => {
        const payload = message.parse(
          JSON.parse(
            new TextDecoder("utf-8", { fatal: true }).decode(plaintext)
          )
        );
        if (
          payload.sender !== pin.owner ||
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
          sender: pin.owner,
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
    pinned: () => saved().length > 0,
    verifiedCodes: () =>
      saved()
        .map((pin) => JSON.stringify(pin))
        .join("\n"),
    async deliveryConsent(
      action: "status" | "approve" | "withdraw",
      membershipSeq: number
    ) {
      if (action === "approve") {
        await checkedPins();
        await client.devices(actor);
      }
      return client.deliveryConsent(action, membershipSeq);
    },
    refresh: async () => sync(await checkedPins()),
    async send(text: string, file?: File) {
      const pins = await checkedPins();
      const messageId = crypto.randomUUID();
      const attachment = file ? await upload(file, messageId) : undefined;
      const page = await sync(pins);
      if (page.more) {
        throw new Error("Read pending messages before sending");
      }
      const payload = message.parse({
        format: "asm-direct-text-v1",
        sender: actor,
        senderDevice: id,
        id: messageId,
        text: text.trim() ? text : file?.name,
        attachment,
      });
      const targets = await Promise.all(
        pins.map(async (pin) => {
          const session = directSession(device, room, pin.fingerprint);
          let prekey: Uint8Array | undefined;
          if (!(await session.established())) {
            const claimed = await client.claim(
              pin.owner,
              pin.device,
              payload.id
            );
            prekey = decode(claimed.prekey);
          }
          return {
            recipient: pin.owner,
            device: pin.device,
            fingerprint: pin.fingerprint,
            prekey,
          };
        })
      );
      const copy = await history.seal({
        room,
        sequence: page.head + 1,
        id: payload.id,
        sender: actor,
        senderDevice: id,
        peerFingerprint: pins.map((pin) => pin.fingerprint).join(","),
        text: payload.text,
        attachment,
      });
      await stageDirect(
        device,
        room,
        new TextEncoder().encode(JSON.stringify(payload)),
        {
          id: payload.id,
          expected: page.head,
          copy,
          files: attachment?.sizes,
        },
        targets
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
    savedHistory: (before?: number) => history.latest(room, before),
    async clearDelivered() {
      const saved = await history.latest(room);
      const last = saved.at(-1);
      if (!last || last.room !== room) {
        throw new Error("No saved history");
      }
      return client.clearDelivered(last.sequence, last.id);
    },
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
