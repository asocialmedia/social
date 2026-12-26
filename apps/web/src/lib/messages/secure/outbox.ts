import { z } from "zod";

import { encryptedSizes } from "./file-transfer";

const identifier = z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/u);
export const batchSchema = z.strictObject({
  id: identifier,
  expected: z.number().int().nonnegative(),
  files: encryptedSizes.optional(),
  packets: z
    .array(
      z.strictObject({
        device: identifier,
        recipient: identifier,
        ciphertext: z
          .string()
          .min(32)
          .max(262_144)
          .regex(/^(?:[a-f0-9]{2})+$/u),
      })
    )
    .min(1)
    .max(256),
});
export type Batch = z.infer<typeof batchSchema>;

export function rejectedBatch(error: unknown) {
  return error instanceof Error && "status" in error && error.status === 412;
}

const table = "pending";

function database() {
  const ready = Promise.withResolvers<IDBDatabase>();
  const open = indexedDB.open("asm-secure-delivery-v1", 1);
  open.addEventListener("upgradeneeded", () =>
    open.result.createObjectStore(table)
  );
  open.addEventListener("success", () => ready.resolve(open.result));
  open.addEventListener("error", () => ready.reject(open.error));
  return ready.promise;
}

async function update(key: string, change?: "clear" | Batch) {
  const db = await database();
  const result = Promise.withResolvers<unknown>();
  try {
    const tx = db.transaction(table, "readwrite", { durability: "strict" });
    const store = tx.objectStore(table);
    if (change === "clear") {
      store.delete(key);
    } else if (change) {
      store.add(change, key);
    }
    const read = store.get(key);
    tx.addEventListener("complete", () => result.resolve(read.result));
    tx.addEventListener("abort", () => result.reject(tx.error));
    return await result.promise;
  } finally {
    db.close();
  }
}

// One immutable batch per writer and room. A failed acknowledgement must
// never cause another ratchet step or replace an unresolved batch.
export function outbox(
  actor: string,
  device: string,
  room: string,
  send: (batch: Batch) => Promise<{ seq: number }>
) {
  const key = JSON.stringify([actor, device, room]);
  const lock = `asm-outbox:${key}`;
  async function flush(value: unknown) {
    const batch = batchSchema.parse(value);
    // A sequence or recipient precondition failure follows the relay's idempotency lookup. It is
    // definitive for this batch. Timeouts and ambiguous failures stay pending.
    const ack = await send(batch).catch(async (error) => {
      if (rejectedBatch(error)) {
        await update(key, "clear");
      }
      throw error;
    });
    if (ack.seq !== batch.expected + 1) {
      throw new Error("Unexpected delivery sequence");
    }
    await update(key, "clear");
    return ack;
  }
  return {
    append(value: Batch) {
      const batch = batchSchema.parse(value);
      if (JSON.stringify(batch).length > 745_000) {
        throw new Error("Batch too large");
      }
      return navigator.locks.request(lock, async () => {
        const pending = await update(key);
        if (pending !== undefined) {
          if (JSON.stringify(pending) !== JSON.stringify(batch)) {
            throw new Error("Unresolved encrypted delivery");
          }
          return flush(pending);
        }
        return flush(await update(key, batch));
      });
    },
    retry: () =>
      navigator.locks.request(lock, async () => {
        const pending = await update(key);
        return pending === undefined ? null : flush(pending);
      }),
  };
}
