import {
  decryptWithMasterKey,
  encryptWithMasterKey,
} from "@asm/messages/crypto";
import { z } from "zod";

import { attachmentInfo } from "./file-transfer";
import { belongsToDevice } from "./session-storage";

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
const sealedBinding = sealedLine.omit({ sequence: true });
const binding = z.strictObject({
  format: z.literal("asm-device-binding-v1"),
  name: z.string(),
  value: z.string(),
});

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
    // Numeric slot 0 is disjoint from every string room ID in the message store.
    const saveBinding = async (
      name: string,
      value: string,
      migrate = false
    ) => {
      if (!belongsToDevice(name, actor, device)) {
        throw new Error("Invalid binding scope");
      }
      const encrypted = await encryptWithMasterKey(
        key,
        JSON.stringify({ format: "asm-device-binding-v1", name, value })
      );
      await access(true, (store) => {
        const index = [actor, device, 0, name];
        if (migrate) {
          store.add(encrypted, index);
        } else {
          store.put(encrypted, index);
        }
        return () => null;
      });
    };
    return {
      saveBinding,
      async bindingNames() {
        const range = IDBKeyRange.bound(
          [actor, device, 0],
          [actor, device, 1],
          false,
          true
        );
        const keys = await access(false, (store) => {
          const request = store.getAllKeys(range);
          return () => request.result;
        });
        return [
          ...new Set([
            ...Object.keys(localStorage).filter((name) =>
              belongsToDevice(name, actor, device)
            ),
            ...keys.map((index) => {
              if (!Array.isArray(index) || typeof index[3] !== "string") {
                throw new TypeError("Invalid device binding");
              }
              return index[3];
            }),
          ]),
        ];
      },
      async readBinding(name: string) {
        if (!belongsToDevice(name, actor, device)) {
          throw new Error("Invalid binding scope");
        }
        const record = await access(false, (store) => {
          const request = store.get([actor, device, 0, name]);
          return (): unknown => request.result;
        });
        if (record === undefined) {
          const legacy = localStorage.getItem(name);
          if (legacy === null) {
            return null;
          }
          // Remove the earlier copy only after the strict transaction commits.
          await saveBinding(name, legacy, true);
          localStorage.removeItem(name);
          return legacy;
        }
        const clear = await decryptWithMasterKey(
          key,
          sealedBinding.parse(record)
        );
        const saved = binding.parse(JSON.parse(clear));
        if (saved.name !== name) {
          throw new Error("Device binding scope mismatch");
        }
        localStorage.removeItem(name);
        return saved.value;
      },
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
