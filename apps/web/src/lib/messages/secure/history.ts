import {
  decryptWithMasterKey,
  encryptWithMasterKey,
} from "@asm/messages/crypto";
import { z } from "zod";

import { attachmentInfo } from "./file-transfer";

const line = z.strictObject({
  room: z.string(),
  sequence: z.number().int().positive(),
  id: z.string(),
  sender: z.string(),
  senderDevice: z.string(),
  peerFingerprint: z.string(),
  attachment: attachmentInfo.optional(),
  text: z.string().min(1).max(16_384),
});
export type LocalLine = z.infer<typeof line>;
export const sealedLine = z.strictObject({
  sequence: z.number().int().positive(),
  iv: z.string(),
  ciphertext: z.string(),
});
export type SealedLine = z.infer<typeof sealedLine>;
const table = "lines";

function database() {
  const ready = Promise.withResolvers<IDBDatabase>();
  const open = indexedDB.open("asm-secure-local-history-v1", 1);
  open.addEventListener("upgradeneeded", () =>
    open.result.createObjectStore(table)
  );
  open.addEventListener("success", () => ready.resolve(open.result));
  open.addEventListener("error", () => ready.reject(open.error));
  return ready.promise;
}

async function access<T>(
  write: boolean,
  operation: (store: IDBObjectStore) => () => T
) {
  const db = await database();
  const ready = Promise.withResolvers<T>();
  try {
    const tx = db.transaction(table, write ? "readwrite" : "readonly", {
      durability: "strict",
    });
    const request = operation(tx.objectStore(table));
    tx.addEventListener("complete", () => ready.resolve(request()));
    tx.addEventListener("abort", () => ready.reject(tx.error));
    return await ready.promise;
  } finally {
    db.close();
  }
}

export async function localHistory(
  actor: string,
  device: string,
  seed: CryptoKey
) {
  const encoder = new TextEncoder();
  const bits = new Uint8Array(
    await crypto.subtle.deriveBits(
      {
        name: "HKDF",
        hash: "SHA-256",
        salt: encoder.encode(device),
        info: encoder.encode(JSON.stringify(["asm-history", 1, actor])),
      },
      seed,
      256
    )
  );
  try {
    const key = await crypto.subtle.importKey("raw", bits, "AES-GCM", false, [
      "encrypt",
      "decrypt",
    ]);
    return {
      async seal(value: LocalLine): Promise<SealedLine> {
        const validated = line.parse(value);
        const encrypted = await encryptWithMasterKey(
          key,
          JSON.stringify(validated)
        );
        return { sequence: validated.sequence, ...encrypted };
      },
      async open(room: string, entry: SealedLine) {
        const decoded = await decryptWithMasterKey(
          key,
          sealedLine.parse(entry)
        );
        const value = line.parse(JSON.parse(decoded));
        if (value.room !== room || value.sequence !== entry.sequence) {
          throw new Error("History scope mismatch");
        }
        return value;
      },
      async save(room: string, entry: SealedLine) {
        await this.open(room, entry);
        await access(true, (store) => {
          const request = store.put(entry, [
            actor,
            device,
            room,
            entry.sequence,
          ]);
          return () => request.result;
        });
      },
      async latest(room: string, before = Number.MAX_SAFE_INTEGER) {
        const range = IDBKeyRange.bound(
          [actor, device, room, 0],
          [actor, device, room, before],
          false,
          true
        );
        const rows = await access(false, (store) => {
          const entries: { index: IDBValidKey; value: unknown }[] = [];
          const request = store.openCursor(range, "prev");
          request.addEventListener("success", () => {
            const cursor = request.result;
            if (cursor) {
              entries.push({ index: cursor.key, value: cursor.value });
              if (entries.length < 50) {
                cursor.continue();
              }
            }
          });
          return () => entries;
        });
        return Promise.all(
          rows.toReversed().map(({ index, value }) => {
            const entry = sealedLine.parse(value);
            if (!Array.isArray(index) || index[3] !== entry.sequence) {
              throw new Error("Mismatched sequence");
            }
            return this.open(room, entry);
          })
        );
      },
    };
  } finally {
    bits.fill(0);
  }
}
export type LocalHistory = Awaited<ReturnType<typeof localHistory>>;
