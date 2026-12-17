import { expect, test } from "bun:test";

import { rosterActions, rosterQuery } from "./roster-policy";

test("only moderators request unbadged participants", () => {
  expect(rosterQuery(true)).toEqual({ badged: false, limit: 50, sort: "role" });
  expect(rosterQuery(false).badged).toBe(true);
});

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
