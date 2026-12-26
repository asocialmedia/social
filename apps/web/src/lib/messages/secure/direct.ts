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
  async function encrypt(
    ctx: CoreCryptoContext,
    plaintext: Uint8Array,
    prekey?: Uint8Array
  ) {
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
    return envelope;
  }
  return {
    encrypt,
    send: (plaintext: Uint8Array, prekey?: Uint8Array) =>
      device.client.transaction((ctx) => encrypt(ctx, plaintext, prekey)),
    stage: (plaintext: Uint8Array, delivery: Delivery, prekey?: Uint8Array) =>
      stageDirect(device, room, plaintext, delivery, [
        {
          recipient: delivery.recipient,
          device: delivery.device,
          fingerprint: verifiedFingerprint,
          prekey,
        },
      ]),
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

type Target = Pick<Delivery, "recipient" | "device"> & {
  fingerprint: string;
  prekey?: Uint8Array;
};

// All outgoing pairwise sessions advance in one CoreCrypto transaction.
// A bad prekey or oversized batch must roll back every recipient's ratchet.
export function stageDirect(
  device: Device,
  room: string,
  plaintext: Uint8Array,
  delivery: Omit<Delivery, "device" | "recipient">,
  targets: Target[]
) {
  if (
    !targets.length ||
    new Set(targets.map((target) => target.fingerprint)).size !== targets.length
  ) {
    throw new Error("Missing or duplicate recipient");
  }
  return device.client.transaction(async (ctx) => {
    const packets = [];
    let first: Uint8Array | undefined;
    for (const target of targets) {
      const session = directSession(device, room, target.fingerprint);
      // oxlint-disable-next-line no-await-in-loop -- CoreCrypto operations share a transaction.
      const envelope = await session.encrypt(ctx, plaintext, target.prekey);
      first ??= envelope;
      const ciphertext = Array.from(envelope, (byte) =>
        byte.toString(16).padStart(2, "0")
      ).join("");
      packets.push({
        recipient: target.recipient,
        device: target.device,
        ciphertext,
      });
    }
    const batch = {
      id: delivery.id,
      expected: delivery.expected,
      files: delivery.files,
      packets,
    };
    if (!first || JSON.stringify(batch).length > 745_000) {
      throw new Error("Private delivery exceeds the limit");
    }
    await stage(ctx, room, batch, delivery.copy);
    return first;
  });
}
