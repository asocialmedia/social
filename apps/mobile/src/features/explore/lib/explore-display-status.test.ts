import { expect, test } from "bun:test";

import type { ExploreData } from "./explore-cache";
import {
  exploreDisplayStatus,
  exploreScrollReset,
  canApplyExploreUpdates,
  peopleDiscoveryStatus,
} from "./explore-display-status";

const emptyPage: ExploreData = {
  communities: [],
  gusts: [],
  nextCursor: null,
  posts: [],
  users: [],
};

test("available cards survive a failed or pending peer source", () => {
  expect(
    exploreDisplayStatus(
      true,
      { data: null, error: "ASM unavailable" },
      "success"
    )
  ).toBe("success");
  expect(
    exploreDisplayStatus(true, { data: null, error: null }, "success")
  ).toBe("success");
  expect(
    exploreDisplayStatus(true, { data: emptyPage, error: null }, "error")
  ).toBe("success");
});

test("empty results wait for a healthy pending source before showing a failure", () => {
  expect(
    exploreDisplayStatus(
      false,
      { data: null, error: "ASM unavailable" },
      "loading"
    )
  ).toBe("loading");
  expect(
    exploreDisplayStatus(false, { data: null, error: null }, "error")
  ).toBe("loading");
  expect(
    exploreDisplayStatus(
      false,
      { data: null, error: "ASM unavailable" },
      "success"
    )
  ).toBe("error");
  expect(
    exploreDisplayStatus(false, { data: emptyPage, error: null }, "error")
  ).toBe("error");
});

test("completed empty sources and people browsing settle without a phantom loader", () => {
  expect(
    exploreDisplayStatus(false, { data: emptyPage, error: null }, "success")
  ).toBe("success");
  expect(exploreDisplayStatus(false, { data: emptyPage, error: null })).toBe(
    "success"
  );
  expect(
    exploreDisplayStatus(false, { data: null, error: "ASM unavailable" })
  ).toBe("error");
});

test("people discovery follows the suggestions query, not the explore cache", () => {
  expect(peopleDiscoveryStatus(true, true, "stale error")).toBe("success");
  expect(peopleDiscoveryStatus(false, true, null)).toBe("loading");
  expect(peopleDiscoveryStatus(false, false, "Couldn't load")).toBe("error");
  expect(peopleDiscoveryStatus(false, false, null)).toBe("success");
});

test("Explore only admits incoming posts at the top outside a refresh", () => {
  expect(canApplyExploreUpdates(true, false, 0)).toBe(true);
  expect(canApplyExploreUpdates(false, false, 0)).toBe(false);
  expect(canApplyExploreUpdates(true, true, 0)).toBe(false);
  for (const offset of [-24, 1, 16, 2400]) {
    expect(canApplyExploreUpdates(true, false, offset)).toBe(false);
  }
});

test("exploreScrollReset clears header motion and clamps offsets for list switches", () => {
  expect(exploreScrollReset(0)).toEqual({
    atTop: true,
    hidden: false,
    motion: "idle",
    offset: 0,
    revealed: false,
  });
  expect(exploreScrollReset(-40)).toEqual({
    atTop: true,
    hidden: false,
    motion: "idle",
    offset: 0,
    revealed: false,
  });
  expect(exploreScrollReset(Number.NaN)).toEqual({
    atTop: true,
    hidden: false,
    motion: "idle",
    offset: 0,
    revealed: false,
  });
  expect(exploreScrollReset(420)).toEqual({
    atTop: false,
    hidden: false,
    motion: "idle",
    offset: 420,
    revealed: false,
  });
});
