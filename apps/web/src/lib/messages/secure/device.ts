import {
  CoreCrypto,
  Database,
  DatabaseKey,
  initWasmModule,
} from "@wireapp/core-crypto";

let ready: Promise<void> | undefined;
export async function openDevice(
  location: string,
  key: Uint8Array,
  onFatal: (error: Error) => Promise<void>
) {
  if (!location || key.length !== 32) {
    throw new Error("Missing device credentials");
  }
  ready ??= initWasmModule({ onFatal });
  await ready;
  const database = await Database.open(location, await DatabaseKey.create(key));
  const client = await CoreCrypto.new(database);
  const fingerprint = await client.transaction(async (ctx) => {
    await ctx.proteusInit();
    return ctx.proteusFingerprint();
  });
  return { client, database, fingerprint };
}

export type Device = Awaited<ReturnType<typeof openDevice>>;
