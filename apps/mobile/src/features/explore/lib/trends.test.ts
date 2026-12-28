import { test, expect } from "bun:test";

import {
  mergeTrends,
  trendLink,
  trendPreviewLimit,
  trendsSchema,
} from "./trends";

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

test("Top Aura retains display names and avatar paths independently of topics", () => {
  const user = {
    type: "aura" as const,
    username: "hero",
    aura: 10_195,
    avatarUrl: "/api/avatar/hero",
    displayName: "A Hero",
  };
  const result = trendsSchema.parse({
    items: [],
    topAura: [user],
    unavailable: [],
  });
  expect(result.topAura).toEqual([user]);
});

test("partial trends retain only unavailable sources, prefer fresh rows and clear healthy empty results", () => {
  const first = trendsSchema.parse({
    items: [
      { type: "hashtag", hashtag: "asm", count: 4 },
      { type: "bluesky_topic", topic: "solar" },
      { type: "bluesky_topic", topic: "space" },
    ],
    topAura: [{ type: "aura", username: "hero", aura: 42 }],
    unavailable: [],
  });
  const next = trendsSchema.parse({
    items: [
      { type: "bluesky_topic", topic: "Solar", displayName: "Solar news" },
    ],
    topAura: [],
    unavailable: ["bluesky", "aura"],
  });
  const result = mergeTrends(first, next);
  expect(result.items.map((item) => trendLink(item).label)).toEqual([
    "Solar news",
    "space",
  ]);
  expect(result.topAura).toEqual(first.topAura);
  expect(
    mergeTrends(first, { items: [], topAura: [], unavailable: [] }).items
  ).toEqual([]);
});

test("Mastodon and RSS topics link to their evidence and reject non-HTTPS destinations", () => {
  const item = {
    type: "coverage_topic",
    source: "mastodon",
    topic: "anime",
    displayName: "#anime",
    description: "Mastodon · 3 authors",
    link: "https://mastodon.social/@name/1",
  };
  const page = {
    items: [
      item,
      {
        ...item,
        source: "rss",
        link: "https://news.example/story",
        description: "RSS · 4 stories",
      },
    ],
    unavailable: [],
    topAura: [],
  };
  const parsed = trendsSchema.parse(page);
  expect(trendPreviewLimit([])).toBe(3);
  expect(trendPreviewLimit(parsed.items)).toBe(4);
  expect(
    trendPreviewLimit([
      ...parsed.items,
      { type: "bluesky_topic", topic: "art" },
    ])
  ).toBe(6);
  expect(parsed.items.map(trendLink).map((row) => row.target)).toEqual(
    page.items.map((row) => row.link)
  );
  expect(
    trendsSchema.safeParse({
      ...page,
      items: [{ ...item, link: "http://unsafe.example/post" }],
    }).success
  ).toBe(false);
});
