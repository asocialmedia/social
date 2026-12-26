import type { CoreCryptoContext } from "@wireapp/core-crypto";

import type { Device } from "./device";

export function issuePrekey(device: Device) {
  return device.client.transaction((ctx) => ctx.proteusNewPrekeyAuto());
}

async function requireVerified(
  ctx: CoreCryptoContext,
  id: string,
  expected: string
) {
  if (!expected || (await ctx.proteusFingerprintRemote(id)) !== expected) {
    throw new Error("Unverified remote device");
  }
}

export function directSession(
  device: Device,
  room: string,
  verifiedFingerprint: string
) {
  if (
    !room ||
    !verifiedFingerprint ||
    verifiedFingerprint === device.fingerprint
  ) {
    throw new Error("Expected a distinct verified peer");
  }
  const context = new TextEncoder().encode(
    `${JSON.stringify(["asm-direct", 1, room])}\n`
  );
  const id = JSON.stringify([room, verifiedFingerprint]);
  return {
    send(plaintext: Uint8Array, prekey?: Uint8Array) {
      return device.client.transaction(async (ctx) => {
        if (!(await ctx.proteusSessionExists(id))) {
          if (!prekey) {
            throw new Error("Missing prekey");
          }
          await ctx.proteusSessionFromPrekey(id, prekey);
        }
        await requireVerified(ctx, id, verifiedFingerprint);
        const payload = new Uint8Array(context.length + plaintext.length);
        payload.set(context);
        payload.set(plaintext, context.length);
        return ctx.proteusEncrypt(id, payload);
      });
    },
    receive(envelope: Uint8Array) {
      return device.client.transaction(async (ctx) => {
        const plaintext = await ctx.proteusDecryptSafe(id, envelope);
        await requireVerified(ctx, id, verifiedFingerprint);
        if (!context.every((byte, index) => plaintext[index] === byte)) {
          throw new Error("Wrong direct conversation");
        }
        return plaintext.slice(context.length);
      });
    },
  };
}
