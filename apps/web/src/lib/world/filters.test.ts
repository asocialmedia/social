import { expect, test } from "bun:test";

import { searchWorld, sortWorld } from "./filters";
import type { WorldStory } from "./stories";

const now = Date.UTC(2026, 11, 27, 12);
const moon: WorldStory = {
  key: "moon",
  title: "Moon landing",
  summary: "Rocket engines",
  author: "Ada",
  tags: ["Orbit"],
  source: "nasa",
  url: "https://example.org/moon",
  published: now,
};
const sun: WorldStory = {
  ...moon,
  key: "sun",
  title: "Solar activity",
  summary: "Sunspot cycle",
  author: "Lee",
  source: "bbc",
  tags: ["Weather"],
  url: "https://example.org/sun",
  published: now - 12 * 3_600_000,
};

test("searches across fields, outlets and pages before applying the result limit", () => {
  const stories = [
    ...Array.from({ length: 25 }, (_, index) => ({
      ...sun,
      url: sun.url + index,
    })),
    moon,
  ];
  expect(
    searchWorld(stories, "all", "  NASA  rocket ORBIT Ada landing ")
  ).toEqual([moon]);
  expect(searchWorld(stories, "bbc", "rocket")).toEqual([]);
  expect(searchWorld(stories, "nasa", "")).toEqual([moon]);
  expect(searchWorld([sun, moon], "all", "example.org")).toHaveLength(2);
  expect(searchWorld([sun, moon], "all", "bbc weather")).toEqual([sun]);
});

test("mixed keeps the original order and chronological sorts put missing dates last", () => {
  const missing = { ...sun, published: 0, key: "unknown" };
  const stories = [sun, missing, moon];
  expect(sortWorld(stories, "Latest", {}, now)).toEqual([moon, sun, missing]);
  expect(sortWorld(stories, "Oldest", {}, now)).toEqual([sun, moon, missing]);
  expect(sortWorld(stories, "Mixed", {}, now)).toEqual([sun, missing, moon]);
});

test("trending discounts older opens, most opened uses raw counts and ties prefer newer stories", () => {
  const stories = [sun, moon];
  const opens = { sun: 10, moon: 5 };
  expect(sortWorld(stories, "Trending", opens, now)).toEqual([moon, sun]);
  expect(sortWorld(stories, "Most opened", opens, now)).toEqual([sun, moon]);
  expect(sortWorld(stories, "Trending", {}, now)).toEqual([moon, sun]);
});
