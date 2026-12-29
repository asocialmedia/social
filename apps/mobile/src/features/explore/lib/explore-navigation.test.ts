import { expect, test } from "bun:test";

import {
  EXPLORE_PAGES,
  exploreColumns,
  explorePageIndex,
} from "./explore-navigation";

test("Explore links and swipes reach four separate pages in web order", () => {
  expect(EXPLORE_PAGES.map((page) => page.label)).toEqual([
    "For you",
    "Gusts",
    "People",
    "Trending",
  ]);
  for (const [index, page] of EXPLORE_PAGES.entries()) {
    expect(explorePageIndex(page.value)).toBe(index);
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
