import { expect, test } from "bun:test";

import {
  exploreColumns,
  explorePages,
  exploreDrawDistance,
} from "./explore-navigation";

test("Explore uses the selected discovery feed as one swipe page before Gusts and People", () => {
  for (const discovery of ["for-you", "trending"] as const) {
    const pages = explorePages(discovery);
    expect(pages.map((page) => page.value)).toEqual([
      discovery,
      "gusts",
      "people",
    ]);
    expect(pages[0].label).toBe(
      discovery === "for-you" ? "For you" : "Trending"
    );
  }
});

test("People uses full width phone cards and adds columns at the web breakpoints", () => {
  expect(
    [320, 430, 671, 672, 931, 932].map((width) =>
      exploreColumns(width, "people")
    )
  ).toEqual([1, 1, 1, 2, 2, 3]);
});

test("Gusts and post grids use the same two to four columns", () => {
  for (const tab of ["for-you", "trending", "gusts"] as const) {
    expect(
      [320, 430, 615, 616, 815, 816, 1200].map((width) =>
        exploreColumns(width, tab)
      )
    ).toEqual([2, 2, 2, 3, 3, 4, 4]);
  }
});

test("Explore renders ahead of a fling and limits work on adjacent pages", () => {
  expect(exploreDrawDistance(900, true)).toBeGreaterThan(900);
  expect(exploreDrawDistance(900, false)).toBeLessThan(450);
  expect(exploreDrawDistance(2400, true)).toBeLessThan(2400);
});
