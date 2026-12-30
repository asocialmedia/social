import { test, expect } from "bun:test";

import type { ExternalPost } from "@asm/protocols/contracts";

import { reviewCandidates } from "./mastodon-review";

test("background review reserves space for endorsed clips without admitting expired or unrelated media", () => {
  const now = Date.now();
  const sample = (
    id: string,
    kind: "image" | "video",
    likes = 0
  ): ExternalPost => ({
    id,
    source: "mastodon",
    revision: "a",
    author: {
      id,
      handle: id,
      displayName: id,
      url: "https://example.org",
      labels: [],
      source: "mastodon",
      upstreamCounts: {},
    },
    text: "a public animation",
    segments: [],
    languages: ["en"],
    labels: [],
    url: "https://example.org",
    countersObservedAt: now,
    createdAt: new Date(now).toISOString(),
    indexedAt: new Date(now).toISOString(),
    media: [{ type: kind, url: "https://example.org", alt: "demo" }],
    upstreamCounts: { likes, quotes: 0, replies: 0, reposts: 0 },
  });
  const rows = [
    { ...sample("a", "image"), countersObservedAt: now - 61_000 },
    sample("b", "image"),
    sample("c", "image"),
    sample("d", "video"),
    sample("e", "video"),
    sample("f", "video", 1),
    { ...sample("g", "video", 2), countersObservedAt: now - 65_000 },
    { ...sample("h", "video", 10), source: "bluesky" as const },
  ];
  expect(reviewCandidates(rows, now).map((post) => post.id)).toEqual([
    "f",
    "d",
    "a",
    "b",
    "c",
  ]);
  const gallery = sample("gallery", "image", 1);
  gallery.media = Array.from({ length: 4 }, () => gallery.media[0]);
  const candidates = reviewCandidates(
    [
      gallery,
      ...Array.from({ length: 20 }, (_, i) => sample(String(i), "image")),
    ],
    now
  );
  expect(candidates[0]).toBe(gallery);
  expect(candidates.flatMap((post) => post.media)).toHaveLength(12);
});
