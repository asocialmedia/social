import { base64url } from "jose";
import { z } from "zod";

const id = z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/u);
export const roster = z.strictObject({
  format: z.enum(["asm-den-mls-v1", "asm-den-mls-v2"]),
  id: z.uuid(),
  version: z.number().int().nonnegative(),
  owner: id,
  members: z
    .array(z.strictObject({ user: id, device: id }))
    .min(2)
    .max(256),
});
export type Roster = z.infer<typeof roster>;
export interface DenMembership {
  owner: string;
  version: number;
  members: string[];
}

export function matchesRoster(group: Roster, den: DenMembership) {
  const members = new Set(den.members);
  if (
    group.owner !== den.owner ||
    !members.has(den.owner) ||
    group.version !== den.version ||
    members.size < 2
  ) {
    return false;
  }
  const participants = new Map<string, Set<string>>();
  for (const { user, device } of group.members) {
    const devices = participants.get(user) ?? new Set<string>();
    if (
      !members.has(user) ||
      devices.has(device) ||
      devices.size >= (group.format === "asm-den-mls-v1" ? 1 : 16)
    ) {
      return false;
    }
    devices.add(device);
    participants.set(user, devices);
  }
  return participants.size === members.size;
}

export async function groupRoom(room: string, group: Roster) {
  const canonical = JSON.stringify([room, roster.parse(group)]);
  const hash = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(canonical)
  );
  return `mls_${base64url.encode(new Uint8Array(hash))}`;
}

export function matchesPackets(
  group: Roster,
  actor: string,
  device: string,
  packets: { recipient: string; device: string; ciphertext: string }[]
) {
  const targets = new Set(
    group.members.map((m) => JSON.stringify([m.user, m.device]))
  );
  if (!targets.delete(JSON.stringify([actor, device]))) {
    return false;
  }
  return (
    targets.size === packets.length &&
    packets.every(
      (packet) =>
        targets.delete(JSON.stringify([packet.recipient, packet.device])) &&
        packet.ciphertext === packets[0].ciphertext
    )
  );
}
