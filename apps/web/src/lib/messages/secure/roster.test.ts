import { expect, test } from "bun:test";

import { groupRoom, matchesRoster, matchesPackets } from "./roster";
import type { Roster } from "./roster";

const den = { owner: "a", version: 3, members: ["a", "b"] };
const group: Roster = {
  format: "asm-den-mls-v2",
  id: crypto.randomUUID(),
  owner: "a",
  version: 3,
  members: [
    { user: "a", device: "phone" },
    { user: "b", device: "phone" },
    { user: "a", device: "tablet" },
  ],
};

test("multi-device rosters cover every current user without relaxing v1 checks", async () => {
  const old: Roster = { ...group, format: "asm-den-mls-v1" };
  expect(matchesRoster(group, den)).toBe(true);
  expect(matchesRoster(old, den)).toBe(false);
  expect(matchesRoster({ ...old, members: old.members.slice(0, 2) }, den)).toBe(
    true
  );
  expect(
    matchesRoster(
      { ...group, members: [...group.members, group.members[1]] },
      den
    )
  ).toBe(false);
  expect(matchesRoster(group, { ...den, members: ["a", "b", "c"] })).toBe(
    false
  );
  expect(matchesRoster(group, { ...den, version: 4 })).toBe(false);
  expect(await groupRoom("room", old)).not.toEqual(
    await groupRoom("room", group)
  );
});
test("Den fanout excludes just the sender and covers all other devices exactly once", () => {
  const peer = { recipient: "b", device: "phone", ciphertext: "abcd" };
  const linked = { recipient: "a", device: "tablet", ciphertext: "abcd" };
  const accepts = (...packets: (typeof peer)[]) =>
    matchesPackets(group, "a", "phone", packets);
  expect(accepts(peer, linked)).toBe(true);
  expect(accepts(peer)).toBe(false);
  expect(accepts(peer, peer)).toBe(false);
  expect(accepts(peer, { ...linked, device: "phone" })).toBe(false);
  expect(accepts(peer, { ...linked, ciphertext: "different" })).toBe(false);
});
