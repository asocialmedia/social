import type { CoreCryptoContext } from "@wireapp/core-crypto";
import { z } from "zod";

import type { Device } from "./device";
import { batchSchema } from "./outbox";
import type { Batch } from "./outbox";

const checkpoint = z.strictObject({
  format: z.literal("asm-direct-outbox-v1"),
  room: z.string().min(1),
  batch: batchSchema,
});
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });

async function read(ctx: CoreCryptoContext) {
  const data = await ctx.getData();
  if (!data?.length) {
    return null;
  }
  return checkpoint.parse(JSON.parse(decoder.decode(data)));
}

// Checkpoint ciphertext inside the same CoreCrypto transaction as the ratchet.
// Never keep a transaction open across a network request.
export async function stage(
  ctx: CoreCryptoContext,
  room: string,
  batch: Batch
) {
  if (await read(ctx)) {
    throw new Error("Pending direct delivery");
  }
  const entry = checkpoint.parse({
    format: "asm-direct-outbox-v1",
    room,
    batch,
  });
  await ctx.setData(encoder.encode(JSON.stringify(entry)));
}

export async function recoverDirect(
  device: Device,
  room: string,
  append: (batch: Batch) => Promise<{ seq: number }>
) {
  const pending = await device.client.transaction(read);
  if (!pending) {
    return null;
  }
  if (pending.room !== room) {
    throw new Error("Pending delivery in another conversation");
  }
  const ack = await append(pending.batch);
  if (ack.seq !== pending.batch.expected + 1) {
    throw new Error("Wrong delivery sequence");
  }
  await device.client.transaction(async (ctx) => {
    const current = await read(ctx);
    if (
      current &&
      current.room === pending.room &&
      JSON.stringify(current.batch) === JSON.stringify(pending.batch)
    ) {
      await ctx.setData(new Uint8Array());
    }
  });
  return ack;
}
