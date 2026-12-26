import { withDeliveryBackoff } from "@asm/messages";
import { calculateJwkThumbprint } from "jose";
import { z } from "zod";

import { signCommand } from "./device-proof";
import { verifyDirectory } from "./directory";
import { fileTransport } from "./file-transfer";
import { outbox } from "./outbox";
import type { Roster } from "./roster";

const identifier = z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/u);
const encrypted = z
  .string()
  .min(32)
  .max(262_144)
  .regex(/^(?:[a-f0-9]{2})+$/u);
const sequence = z.number().int().nonnegative();
const success = z.strictObject({ ok: z.literal(true) });
const pairing = z.strictObject({
  format: z.literal("asm-link-device-v1"),
  owner: identifier,
  device: identifier,
  key: z.string().regex(/^[a-zA-Z0-9_-]{43}$/u),
  fingerprint: z.string().regex(/^[a-f0-9]{64}$/u),
});
export async function pairingCode(
  owner: string,
  device: string,
  fingerprint: string,
  keys: CryptoKeyPair
) {
  const key = await calculateJwkThumbprint(keys.publicKey);
  return JSON.stringify(
    pairing.parse({
      format: "asm-link-device-v1",
      owner,
      device,
      fingerprint,
      key,
    })
  );
}

const directory = z.strictObject({
  devices: z.array(
    z.strictObject({
      device: identifier,
      key: z.string().regex(/^[a-zA-Z0-9_-]{43}$/u),
      fingerprint: z.string().regex(/^[a-f0-9]{64}$/u),
    })
  ),
});
const page = z.strictObject({
  head: sequence,
  more: z.boolean(),
  items: z
    .array(
      z.strictObject({
        sender: identifier,
        senderDevice: identifier,
        id: identifier,
        seq: sequence,
        ciphertext: encrypted,
      })
    )
    .max(8),
});

export class DeliveryFailureError extends Error {
  readonly status: number;
  constructor(status: number) {
    super("Secure delivery unavailable");
    this.name = "DeliveryFailureError";
    this.status = status;
  }
}

export function deliveryClient(
  actor: string,
  device: string,
  fingerprint: string,
  keys: CryptoKeyPair
) {
  return (room: string, group?: Roster) => {
    const url = `/api/messages/conversations/${identifier.parse(room)}/secure`;
    async function request<T>(
      command: unknown,
      shape: z.ZodType<T>,
      owner?: string,
      observe?: (checkpoint: string | undefined) => void
    ) {
      const signed = await signCommand(
        keys,
        actor,
        device,
        room,
        command,
        group
      );
      const body = JSON.stringify(signed);
      if (body.length > 1_000_000) {
        throw new DeliveryFailureError(413);
      }
      const signal = AbortSignal.timeout(10_000);
      const response = await withDeliveryBackoff(() =>
        fetch(url, {
          method: "POST",
          body,
          credentials: "same-origin",
          mode: "same-origin",
          headers: { "content-type": "application/json" },
          cache: "no-store",
          redirect: "error",
          signal,
        })
      );
      if (!response.ok) {
        throw new DeliveryFailureError(response.status);
      }
      const result = shape.parse(await response.json());
      if (owner !== undefined) {
        const { devices } = directory.parse(result);
        if (owner === actor) {
          const thumbprint = await calculateJwkThumbprint(keys.publicKey);
          const local = devices.filter((entry) => entry.device === device);
          if (
            local.length !== 1 ||
            local[0]?.key !== thumbprint ||
            local[0]?.fingerprint !== fingerprint
          ) {
            throw new Error("Unrecognized local device");
          }
        }
        const checkpoint = await verifyDirectory(
          process.env.NEXT_PUBLIC_ASM_DIRECTORY_KEY,
          response.headers.get("x-asm-directory"),
          signed,
          owner,
          devices
        );
        observe?.(checkpoint);
      }
      return result;
    }
    return {
      pairingCode: () => pairingCode(actor, device, fingerprint, keys),
      approve: (code: string) => {
        if (code.length > 1024) {
          throw new Error("Invalid device code");
        }
        const target = pairing.parse(JSON.parse(code));
        if (target.owner !== actor || target.device === device) {
          throw new Error("Wrong account or device");
        }
        return request(
          {
            op: "approve",
            device: target.device,
            key: target.key,
            fingerprint: target.fingerprint,
          },
          success
        );
      },
      deliveryConsent: (
        action: "status" | "approve" | "withdraw",
        membershipSeq: number
      ) =>
        request(
          {
            op: "deliveryConsent",
            action,
            version: group ? 2 : 1,
            membershipSeq: group?.version ?? membershipSeq,
          },
          z.strictObject({
            version: z.union([z.literal(0), z.literal(1), z.literal(2)]),
            approved: sequence,
            required: sequence,
            mine: z.boolean(),
          })
        ),
      enroll: () => request({ op: "enroll", fingerprint }, success),
      devices: (
        owner: string,
        observe?: (checkpoint: string | undefined) => void
      ) => request({ op: "devices", owner }, directory, owner, observe),
      revoke: (target: string) =>
        request({ op: "revoke", device: target }, success),
      publish: (prekey: string) =>
        request({ op: "publish", device, prekey }, success),
      claim: (owner: string, target: string, id: string) =>
        request(
          { op: "claim", owner, device: target, id },
          z.strictObject({ prekey: encrypted })
        ),
      clearDelivered: (through: number, id: string) =>
        request(
          { op: "clearDelivered", through, id },
          z.strictObject({ cleared: sequence })
        ),
      read: (after: number) => request({ op: "read", device, after }, page),
      ...fileTransport(request),
      ...outbox(
        actor,
        device,
        group ? JSON.stringify([room, group]) : room,
        (batch) =>
          request({ ...batch, op: "append" }, z.strictObject({ seq: sequence }))
      ),
    };
  };
}
