import { normalizeMessageSearchQuery } from "@asm/messages/normalization";
import { z } from "zod";

import { archiveLocation, archiveRecipient } from "./native-archive";
import {
  browser,
  directory,
  identifier,
  RejectedBatchError,
  success,
} from "./native-enrollment";
import type { LocalDevice, nativeEnrollment } from "./native-enrollment";
import { attachmentInfo, encryptedSizes, nativeFiles } from "./native-files";
import type { PrivateFile } from "./native-files";

export class ChangedDeviceError extends Error {
  override name = "ChangedDeviceError";
}

const verification = browser.extend({
  format: z.literal("asm-verify-direct-v1"),
  room: identifier,
  owner: identifier,
  peer: identifier,
});
const codes = verification.array().min(1).max(31);
type Pins = z.infer<typeof codes>;
const sequence = z.number().int().nonnegative();
const encrypted = z
  .string()
  .min(32)
  .max(262_144)
  .regex(/^(?:[a-f0-9]{2})+$/u);
const address = {
  sender: identifier,
  senderDevice: identifier,
  id: identifier,
};
const page = z.strictObject({
  head: sequence,
  more: z.boolean(),
  items: z
    .strictObject({ ...address, seq: sequence, ciphertext: encrypted })
    .array()
    .max(8),
});
const state = z.strictObject({
  lines: z
    .strictObject({
      ...address,
      text: z.string().min(1).max(16_384),
      sequence,
      hasAttachment: z.boolean(),
      attachment: attachmentInfo.optional(),
    })
    .array()
    .max(50),
  batch: z
    .strictObject({
      op: z.literal("append"),
      id: identifier,
      expected: sequence,
      files: encryptedSizes.optional(),
      packets: z
        .strictObject({
          device: identifier,
          recipient: identifier,
          ciphertext: encrypted,
        })
        .array()
        .min(1)
        .max(255),
    })
    .optional(),
});
export interface Store {
  getItemAsync: (key: string) => Promise<string | null>;
  setItemAsync: (key: string, value: string) => Promise<void>;
}
export interface Client {
  transfer: (input: object) => Promise<unknown>;
  mailbox: (
    identity: LocalDevice,
    room: string,
    command: object
  ) => Promise<unknown>;
  prekey: (identity: LocalDevice) => Promise<Uint8Array>;
}
export type Enrollment = Pick<
  Awaited<ReturnType<typeof nativeEnrollment>>,
  "current" | "room" | "request" | "code"
>;
export function nativeThread(
  client: Client,
  session: Enrollment,
  peer: string,
  storage: Store,
  uuid: () => string
) {
  const { current, room, request } = session;
  const { actor, device } = current;
  if (actor === peer) {
    throw new Error("Invalid peer");
  }
  const code = JSON.stringify(
    verification.parse({
      ...JSON.parse(session.code),
      format: "asm-verify-direct-v1",
      room,
      peer,
    })
  );
  const storageKey = ["asm.direct.v1", actor, device, room, peer].join(".");
  const mailbox = (command: object) => client.mailbox(current, room, command);
  const established = async (fingerprint: string) =>
    z.boolean().parse(await mailbox({ op: "established", fingerprint }));
  async function check(pins: Pins) {
    if (
      !pins.some((p) => p.owner === peer) ||
      new Set(pins.map((p) => p.fingerprint)).size !== pins.length ||
      pins.some(
        (p) =>
          p.room !== room ||
          p.fingerprint === current.fingerprint ||
          !(
            (p.owner === actor && p.peer === peer && p.device !== device) ||
            (p.owner === peer && p.peer === actor)
          )
      )
    ) {
      throw new Error("Wrong verification codes");
    }
    await Promise.all(
      [...new Set(pins.map((p) => p.owner))].map(async (owner) => {
        const { devices } = directory.parse(
          await request({ op: "devices", owner })
        );
        for (const pin of pins.filter((p) => p.owner === owner)) {
          if (
            !devices.some(
              (d) =>
                d.device === pin.device &&
                d.key === pin.key &&
                d.fingerprint === pin.fingerprint
            )
          ) {
            throw new ChangedDeviceError("Device changed");
          }
        }
      })
    );
    return pins;
  }
  async function saved() {
    const value = await storage.getItemAsync(storageKey);
    return check(codes.parse(JSON.parse(value ?? "[]")));
  }
  async function verify(input: string) {
    if (input.length > 31_744) {
      throw new Error("Too many codes");
    }
    const pins = await check(
      codes.parse(
        input
          .trim()
          .split(/\r?\n/u)
          .map((line) => JSON.parse(line))
      )
    );
    for (const pin of pins) {
      // oxlint-disable-next-line no-await-in-loop -- Serialize changes to the native device store.
      if (!(await established(pin.fingerprint))) {
        // oxlint-disable-next-line no-await-in-loop -- Publish each key before issuing the next.
        const bytes = await client.prekey(current);
        const prekey = Array.from(bytes, (b) =>
          b.toString(16).padStart(2, "0")
        ).join("");
        // oxlint-disable-next-line no-await-in-loop -- Stop on failed publication.
        success.parse(await request({ op: "publish", device, prekey }));
      }
    }
    await storage.setItemAsync(storageKey, JSON.stringify(pins));
  }
  function prepare(pins: Pins, id: string) {
    return Promise.all(
      pins.map(async (pin) => {
        const target = {
          recipient: pin.owner,
          device: pin.device,
          fingerprint: pin.fingerprint,
        };
        if (await established(pin.fingerprint)) {
          return target;
        }
        const { prekey } = z
          .strictObject({ prekey: encrypted.max(16_384) })
          .parse(
            await request({
              op: "claim",
              owner: pin.owner,
              device: pin.device,
              id,
            })
          );
        return { ...target, prekey };
      })
    );
  }
  return {
    code,
    verify,
    ...nativeConversation(client, session, uuid, saved, prepare),
  };
}

interface Recipient {
  owner: string;
  device: string;
  fingerprint?: string;
}
export function nativeConversation<T extends Recipient[]>(
  client: Client,
  session: Enrollment,
  uuid: () => string,
  saved: (approving?: boolean) => Promise<T>,
  prepare?: (pins: T, id: string) => Promise<object[]>,
  group?: object
) {
  const { current, room } = session;
  const { actor, device } = current;
  const request = (command: object) => session.request(command, group);
  const files = nativeFiles(client.transfer, request);
  const mailbox = (command: object) =>
    client.mailbox(current, room, group ? { ...command, group } : command);
  const read = async () => state.parse(await mailbox({ op: "read" }));
  async function recover() {
    const snapshot = await read();
    const { batch } = snapshot;
    if (!batch) {
      return { ...snapshot, confirmedId: undefined };
    }
    const { seq } = z.strictObject({ seq: sequence }).parse(
      await request(batch).catch(async (error: unknown) => {
        if (error instanceof RejectedBatchError) {
          await mailbox({ op: "reject", id: batch.id });
        }
        throw error;
      })
    );
    if (seq !== batch.expected + 1) {
      throw new Error("Wrong sequence");
    }
    await mailbox({ op: "confirm", id: batch.id, sequence: seq });
    return { ...(await read()), confirmedId: batch.id };
  }
  async function sync(pins: T) {
    const { lines, confirmedId } = await recover();
    const after = lines.at(-1)?.sequence ?? 0;
    const { items, head, more } = page.parse(
      await request({ op: "read", device, after })
    );
    if (head < after) {
      throw new Error("Invalid head");
    }
    for (const item of items) {
      const pin = pins.find(
        (p) => p.owner === item.sender && p.device === item.senderDevice
      );
      if (!pin) {
        throw new ChangedDeviceError("Unverified sender");
      }
      if (item.seq > head) {
        throw new Error("Invalid sequence");
      }
      // oxlint-disable-next-line no-await-in-loop -- Commit in sequence order.
      await mailbox({ op: "receive", fingerprint: pin.fingerprint, item });
    }
    const latest = await read();
    return { head, more, lines: latest.lines, confirmedId };
  }
  return {
    async clearDelivered() {
      const snapshot = await read();
      const last = snapshot.lines.at(-1);
      if (!last || snapshot.batch) {
        throw new Error("Refresh private messages first");
      }
      return z.strictObject({ cleared: sequence }).parse(
        await request({
          op: "clearDelivered",
          through: last.sequence,
          id: last.id,
        })
      );
    },
    ...localTextHistory(mailbox),
    async history() {
      const snapshot = await read();
      return snapshot.lines;
    },
    async search(query: string, before?: number) {
      const { valid, tokens } = normalizeMessageSearchQuery(query);
      if (!valid || !tokens.length) {
        throw new Error("Invalid search");
      }
      const matches = z
        .strictObject({ lines: state.shape.lines, more: z.boolean() })
        .parse(await mailbox({ op: "search", tokens, before }));
      return {
        lines: matches.lines,
        before: matches.more ? matches.lines.at(-1)?.sequence : undefined,
      };
    },
    async deliveryConsent(
      action: "approve" | "withdraw" | "status",
      membershipSeq: number
    ) {
      if (action === "approve") {
        await sync(await saved(true));
      }
      return z
        .strictObject({
          version: z.union([z.literal(0), z.literal(1), z.literal(2)]),
          approved: sequence,
          required: sequence,
          mine: z.boolean(),
        })
        .parse(
          await request({
            op: "deliveryConsent",
            action,
            version: group ? 2 : 1,
            membershipSeq,
          })
        );
    },
    refresh: async () => sync(await saved()),
    async download(
      line: z.infer<typeof state>["lines"][number],
      part: "file" | "thumbnail",
      destination: string
    ) {
      if (!line.attachment) {
        throw new Error("File unavailable");
      }
      await saved();
      await files.download(line.sequence, line.attachment, part, destination);
    },
    async send(
      body: string,
      onStaged?: (id: string) => void,
      file?: PrivateFile
    ) {
      const text = body.trim() ? body : (file?.name ?? "");
      if (!text.trim() || text.length > 16_384) {
        throw new Error("Invalid message");
      }
      const pins = await saved();
      const { head, more } = await sync(pins);
      if (more) {
        throw new Error("Refresh before sending");
      }
      const id = identifier.parse(uuid());
      const attachment = file ? await files.upload(id, file) : undefined;
      const targets = await prepare?.(pins, id);
      await mailbox({
        op: "stage",
        expected: head,
        targets,
        payload: {
          format: group ? "asm-den-text-v1" : "asm-direct-text-v1",
          id,
          sender: actor,
          senderDevice: device,
          text,
          attachment,
        },
      });
      onStaged?.(id);
      const { lines, confirmedId } = await recover();
      return { lines, more: false, head: head + 1, confirmedId };
    },
  };
}

export function localTextHistory(
  mailbox: (command: object) => Promise<unknown>
) {
  return {
    async exportHistory(recipient: string, directoryUri: string) {
      z.literal(true).parse(
        await mailbox({
          op: "export",
          recipient: archiveRecipient.parse(recipient),
          directory: archiveLocation.parse(directoryUri),
        })
      );
    },
    async savedHistory(before?: number) {
      const cursor =
        before === undefined ? undefined : sequence.positive().parse(before);
      const { lines, more } = z
        .strictObject({ lines: state.shape.lines, more: z.boolean() })
        .parse(await mailbox({ op: "history", before: cursor }));
      if (
        (more && lines.length !== 50) ||
        lines.some(
          (line, index) =>
            line.sequence < 1 ||
            (cursor !== undefined && line.sequence >= cursor) ||
            (index > 0 && lines[index - 1].sequence >= line.sequence)
        )
      ) {
        throw new Error("Invalid local history page");
      }
      return { lines, before: more ? lines[0].sequence : undefined };
    },
  };
}
