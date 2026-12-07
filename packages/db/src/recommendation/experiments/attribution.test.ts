import { expect, test } from "bun:test";

import { rankingAssignment } from "./attribution";

test("stable opt-in experiments default to control", () => {
  expect(rankingAssignment("u", 0).variant).toBe("control");
  expect(rankingAssignment("u", 100).variant).toBe("balanced");
  expect(rankingAssignment("u", 25)).toEqual(rankingAssignment("u", 25));
});
