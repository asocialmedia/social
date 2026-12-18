import { test, expect } from "bun:test";

import { trendLink, trendsSchema } from "./trends";

test("trends route native tags, accounts and external searches without following arbitrary links", () => {
  const data = trendsSchema.parse({
    items: [
      { type: "hashtag", hashtag: "#hello", count: 5 },
      { type: "bluesky_topic", topic: "foo & bar", link: "file:///tmp" },
      { type: "mention", username: "hero", count: 2 },
    ],
    topAura: [{ type: "aura", username: "top", aura: 42 }],
    unavailable: [],
  });
  expect(
    [...data.items, ...data.topAura].map(trendLink).map((row) => row.target)
  ).toEqual([
    "hello",
    "https://bsky.app/search?q=foo%20%26%20bar",
    "hero",
    "top",
  ]);
});
