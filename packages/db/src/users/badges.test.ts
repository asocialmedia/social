import { describe, expect, test } from "bun:test";

import { getUserBadges } from "./badges";

describe("getUserBadges", () => {
  test("returns the badges array when present", () => {
    expect(
      getUserBadges({ badge: "dev", badges: ["dev", "shitposter"] })
    ).toEqual(["dev", "shitposter"]);
  });

  test("falls back to the legacy single badge when the array is empty", () => {
    expect(getUserBadges({ badge: "author", badges: [] })).toEqual(["author"]);
    expect(getUserBadges({ badge: "author" })).toEqual(["author"]);
  });

  test("merges the legacy badge with the array and orders by precedence", () => {
    expect(
      getUserBadges({ badge: "author", badges: ["early", "author"] })
    ).toEqual(["author", "early"]);
  });

  test("dedupes values and returns an empty list for no badges", () => {
    expect(getUserBadges({ badge: null, badges: ["dev", "dev"] })).toEqual([
      "dev",
    ]);
    expect(getUserBadges({ badge: null, badges: [] })).toEqual([]);
  });
});
