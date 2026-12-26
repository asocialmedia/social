import type { CoreCryptoContext } from "@wireapp/core-crypto";

import { stage } from "./checkpoint";
import type { Device } from "./device";
import type { AttachmentInfo } from "./file-transfer";
import type { SealedLine } from "./history";

interface Delivery {
  recipient: string;
  device: string;
  expected: number;
  id: string;
  copy?: SealedLine;
  files?: AttachmentInfo["sizes"];
}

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
  function encrypt(
    plaintext: Uint8Array,
    prekey?: Uint8Array,
    delivery?: Delivery
  ) {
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
      const envelope = await ctx.proteusEncrypt(id, payload);
      if (delivery) {
        const ciphertext = Array.from(envelope, (byte) =>
          byte.toString(16).padStart(2, "0")
        ).join("");
        await stage(
          ctx,
          room,
          {
            id: delivery.id,
            expected: delivery.expected,
            ...(delivery.files ? { files: delivery.files } : {}),
            packets: [
              {
                recipient: delivery.recipient,
                device: delivery.device,
                ciphertext,
              },
            ],
          },
          delivery.copy
        );
      }
      return envelope;
    });
  }
  return {
    send: (plaintext: Uint8Array, prekey?: Uint8Array) =>
      encrypt(plaintext, prekey),
    stage: (plaintext: Uint8Array, delivery: Delivery, prekey?: Uint8Array) =>
      encrypt(plaintext, prekey, delivery),
    established: () =>
      device.client.transaction((ctx) => ctx.proteusSessionExists(id)),
    receive(
      envelope: Uint8Array,
      archive?: (payload: Uint8Array) => Promise<SealedLine>
    ) {
      return device.client.transaction(async (ctx) => {
        const plaintext = await ctx.proteusDecryptSafe(id, envelope);
        await requireVerified(ctx, id, verifiedFingerprint);
        if (!context.every((byte, index) => plaintext[index] === byte)) {
          throw new Error("Wrong direct conversation");
        }
        const decoded = plaintext.slice(context.length);
        if (archive) {
          await stage(ctx, room, undefined, await archive(decoded));
        }
        return decoded;
      });
    },
  };
}
