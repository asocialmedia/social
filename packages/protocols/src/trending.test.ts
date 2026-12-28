import { expect, test } from "bun:test";

import {
  externalTrendEvidence,
  externalTrendingMomentum,
  isExternalTrendingPost,
} from "./trending";

test("Bluesky Trending requires ten real engagements and handles unknown metrics conservatively", () => {
  const quiet = { likes: 0, quotes: 0, replies: 0, reposts: 0 };
  expect(isExternalTrendingPost({ upstreamCounts: quiet })).toBe(false);
  expect(
    isExternalTrendingPost({ upstreamCounts: { ...quiet, likes: 9 } })
  ).toBe(false);
  expect(
    isExternalTrendingPost({ upstreamCounts: { ...quiet, likes: 10 } })
  ).toBe(true);
  expect(
    isExternalTrendingPost({
      upstreamCounts: { likes: 0, quotes: 2, replies: 3, reposts: 5 },
    })
  ).toBe(true);
  expect(
    isExternalTrendingPost({
      upstreamCounts: { ...quiet, likes: Number.NaN, replies: Infinity },
    })
  ).toBe(false);
});

test("Trending momentum preserves independent engagement and dampens reply-only pile-ons", () => {
  const hot = { likes: 40, replies: 0, reposts: 0, quotes: 0 };
  const rising = externalTrendingMomentum(hot, 1 / 3);
  expect(rising).toBeGreaterThan(
    externalTrendingMomentum({ ...hot, likes: 1000 }, 24)
  );
  expect(rising).toBeGreaterThan(
    externalTrendingMomentum({ ...hot, likes: 0, replies: 50_000 }, 0)
  );
  expect(rising).toBeLessThan(
    externalTrendingMomentum({ ...hot, reposts: 4 }, 1 / 3)
  );
  expect(rising).toBeGreaterThan(externalTrendingMomentum(hot, Number.NaN));
});

test("external trend evidence uses bounded integer counts and a finite age on the Rust wire", () => {
  const counts = { likes: Infinity, replies: -1, reposts: 7.1, quotes: 1e12 };
  expect(externalTrendEvidence(counts, -3)).toEqual([0, 0, 7, 0, 2 ** 32 - 1]);
  expect(externalTrendEvidence(counts, Number.NaN)[0]).toBe(93 * 24);
});

test("small-network trend evidence needs timely endorsements and ignores replies alone", () => {
  const sample = {
    source: "mastodon" as const,
    createdAt: "2026-10-18T10:00:00Z",
    countersObservedAt: Date.parse("2026-10-18T18:00:00Z"),
    upstreamCounts: { likes: 1, reposts: 1, quotes: 0, replies: 0 },
  };
  expect(isExternalTrendingPost(sample)).toBe(true);
  expect(isExternalTrendingPost({ ...sample, source: "bluesky" })).toBe(false);
  expect(
    isExternalTrendingPost({
      ...sample,
      upstreamCounts: { ...sample.upstreamCounts, reposts: 0, replies: 6 },
    })
  ).toBe(false);
  expect(
    isExternalTrendingPost({
      ...sample,
      countersObservedAt: sample.countersObservedAt + 86_400_000,
    })
  ).toBe(false);
  expect(isExternalTrendingPost({ ...sample, createdAt: "invalid" })).toBe(
    false
  );
});
