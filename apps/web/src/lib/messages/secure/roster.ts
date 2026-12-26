import { base64url } from "jose";
import { z } from "zod";

const id = z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/u);
export const roster = z.strictObject({
  format: z.literal("asm-den-mls-v1"),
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
  return (
    group.owner === den.owner &&
    members.has(den.owner) &&
    group.version === den.version &&
    group.members.length === members.size &&
    group.members.every((member) => members.delete(member.user))
  );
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
  packets: { recipient: string; device: string; ciphertext: string }[]
) {
  const targets = new Map(
    group.members
      .filter((member) => member.user !== actor)
      .map((member) => [member.user, member.device])
  );
  return (
    targets.size === packets.length &&
    packets.every(
      (packet) =>
        targets.get(packet.recipient) === packet.device &&
        targets.delete(packet.recipient) &&
        packet.ciphertext === packets[0].ciphertext
    )
  );
}
