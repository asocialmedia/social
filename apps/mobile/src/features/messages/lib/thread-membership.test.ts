import { expect, test } from "bun:test";

import { readThreadMembership } from "./thread-membership";

test("thread device controls only accept a complete invited roster for the current actor", () => {
  const roster = { owner: "owner", members: ["owner", "viewer"], version: 14 };
  expect(readThreadMembership(roster, "viewer")).toEqual(roster);
  expect(readThreadMembership(roster, "outsider")).toBeNull();
  expect(
    readThreadMembership({ ...roster, owner: "missing" }, "viewer")
  ).toBeNull();
  expect(
    readThreadMembership({ ...roster, members: ["owner", "owner"] }, "owner")
  ).toBeNull();
  expect(
    readThreadMembership({ ...roster, version: null }, "viewer")
  ).toBeNull();
});
