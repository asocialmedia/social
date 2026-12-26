import type { CoreCryptoContext } from "@wireapp/core-crypto";
import { z } from "zod";

import type { Device } from "./device";
import { sealedLine } from "./history";
import type { LocalHistory, SealedLine } from "./history";
import { batchSchema, rejectedSequence } from "./outbox";
import type { Batch } from "./outbox";

const checkpoint = z.strictObject({
  format: z.literal("asm-direct-outbox-v1"),
  room: z.string().min(1),
  batch: batchSchema.optional(),
  copy: sealedLine.optional(),
});
const collection = z.strictObject({
  format: z.literal("asm-room-outboxes-v2"),
  entries: z.array(checkpoint).min(2).max(128),
});
type Entry = z.infer<typeof checkpoint>;
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });

async function read(ctx: CoreCryptoContext) {
  const data = await ctx.getData();
  if (!data?.length) {
    return [];
  }
  const value = z
    .union([checkpoint, collection])
    .parse(JSON.parse(decoder.decode(data)));
  if ("room" in value) {
    return [value];
  }
  if (
    new Set(value.entries.map((entry) => entry.room)).size !==
    value.entries.length
  ) {
    throw new Error("Duplicate pending room");
  }
  return value.entries;
}

// Retain the original single-entry representation whenever possible.
async function write(ctx: CoreCryptoContext, entries: Entry[]) {
  if (!entries.length) {
    return ctx.setData(new Uint8Array());
  }
  const value =
    entries.length === 1
      ? entries[0]
      : collection.parse({ format: "asm-room-outboxes-v2", entries });
  const bytes = encoder.encode(JSON.stringify(value));
  if (bytes.length > 8 * 1024 * 1024) {
    throw new Error("Pending delivery limit reached");
  }
  await ctx.setData(bytes);
}

// Checkpoint ciphertext inside the same CoreCrypto transaction as the ratchet.
// Never keep a transaction open across a network request.
export async function stage(
  ctx: CoreCryptoContext,
  room: string,
  batch?: Batch,
  copy?: SealedLine
) {
  const pending = await read(ctx);
  if (pending.some((item) => item.room === room)) {
    throw new Error("Pending direct delivery");
  }
  const entry = checkpoint.parse({
    format: "asm-direct-outbox-v1",
    room,
    batch,
    copy,
  });
  await write(ctx, [...pending, entry]);
}

export async function recoverDirect(
  device: Device,
  room: string,
  append: (batch: Batch) => Promise<{ seq: number }>,
  history?: LocalHistory
) {
  const entries = await device.client.transaction(read);
  const pending = entries.find((item) => item.room === room);
  if (!pending) {
    return null;
  }

  if (pending.copy && !history) {
    throw new Error("Missing device history");
  }
  const clear = async () => {
    await device.client.transaction(async (ctx) => {
      const latest = await read(ctx);
      const current = latest.find((item) => item.room === room);
      if (current && JSON.stringify(current) === JSON.stringify(pending)) {
        await write(
          ctx,
          latest.filter((item) => item.room !== room)
        );
      }
    });
  };
  const ack = pending.batch
    ? await append(pending.batch).catch(async (error) => {
        if (rejectedSequence(error)) {
          await clear();
        }
        throw error;
      })
    : { seq: pending.copy?.sequence };
  if (
    !ack.seq ||
    (pending.batch && ack.seq !== pending.batch.expected + 1) ||
    (pending.copy && ack.seq !== pending.copy.sequence)
  ) {
    throw new Error("Wrong delivery sequence");
  }
  if (pending.copy && history) {
    await history.save(room, pending.copy);
  }
  await clear();
  return ack;
}
