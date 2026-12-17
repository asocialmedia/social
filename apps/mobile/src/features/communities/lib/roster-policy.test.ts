import { expect, test } from "bun:test";

import {
  chatRosterAccess,
  loadCurrentRoster,
  rosterActions,
  selectedRosterAction,
  rosterQuery,
  topMembers,
  topMembersQuery,
} from "./roster-policy";

test("aura leaders preserve server order and omit the owner and inactive members", () => {
  const members = Array.from({ length: 14 }, (_, id) => ({
    id,
    role: "MEMBER",
    status: "ACTIVE",
  }));
  expect(topMembersQuery).toEqual({ limit: 13, sort: "aura" });
  expect(
    topMembers([
      { id: 99, role: "OWNER", status: "ACTIVE" },
      { id: 98, role: "MEMBER", status: "PENDING" },
      ...members,
    ])
  ).toEqual(members.slice(0, 12));
});

test("only moderators request unbadged participants", () => {
  expect(rosterQuery(true)).toEqual({ badged: false, limit: 50, sort: "role" });
  expect(rosterQuery(false).badged).toBe(true);
});

test.each([true, false])(
  "updates the People filter when moderation changes from %s",
  async (hint) => {
    const filters: boolean[] = [];
    const roster = await loadCurrentRoster(hint, (query) => {
      filters.push(query.badged);
      return Promise.resolve({ canModerate: !hint, badged: query.badged });
    });
    expect(filters).toEqual([!hint, hint]);
    expect(roster).toEqual({ canModerate: !hint, badged: hint });
  }
);

test("protect self and owners and reserve moderator appointments for owners", () => {
  expect(rosterActions("OWNER", "MEMBER", true)).toEqual([]);
  expect(rosterActions("MODERATOR", "OWNER", false)).toEqual([]);
  expect(rosterActions("MEMBER", "PARTICIPANT", false)).toEqual([]);
  expect(rosterActions("MODERATOR", "MODERATOR", false)).toEqual([]);
  expect(
    rosterActions("MODERATOR", "PARTICIPANT", false).map(
      (action) => action.role
    )
  ).toEqual(["MEMBER"]);
  expect(
    rosterActions("OWNER", "MEMBER", false).map((action) => action.role)
  ).toEqual(["MODERATOR", "PARTICIPANT"]);
});

test("chat drawer respects private access and active staff roles", () => {
  expect(chatRosterAccess("PRIVATE", null).visible).toBe(false);
  expect(
    chatRosterAccess("PRIVATE", { role: "OWNER", status: "PENDING" })
  ).toEqual({ visible: false, canModerate: false });
  expect(chatRosterAccess("PUBLIC", null)).toEqual({
    visible: true,
    canModerate: false,
  });
  expect(
    chatRosterAccess("PRIVATE", { role: "MODERATOR", status: "ACTIVE" })
  ).toEqual({ visible: true, canModerate: true });
});

test("saving a role requires an explicit selection that is still permitted", () => {
  expect(
    selectedRosterAction("OWNER", "PARTICIPANT", false, null)
  ).toBeUndefined();
  expect(
    selectedRosterAction("OWNER", "PARTICIPANT", false, "MODERATOR")?.role
  ).toBe("MODERATOR");
  expect(
    selectedRosterAction("MODERATOR", "PARTICIPANT", false, "MODERATOR")
  ).toBeUndefined();
  expect(
    selectedRosterAction("OWNER", "MODERATOR", false, "MODERATOR")
  ).toBeUndefined();
  expect(
    selectedRosterAction("OWNER", "PARTICIPANT", true, "MEMBER")
  ).toBeUndefined();
});
