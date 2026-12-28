import { expect, test } from "bun:test";

import { recentCommunityVisits } from "./recent-community-visits";

test("native stats retain six most recent visits on Hermes without copying array methods", () => {
  const visits = Object.freeze(
    Object.defineProperty(
      [1, 4, 6, 3, 7, 2, 5].map((visitedAt) => ({ visitedAt })),
      "toSorted",
      { value: undefined }
    )
  );
  expect(recentCommunityVisits(visits).map((row) => row.visitedAt)).toEqual([
    7, 6, 5, 4, 3, 2,
  ]);
  expect(visits[0].visitedAt).toBe(1);
});
