import { expect, test } from "bun:test";

import {
  externalTrendEvidence,
  externalTrendingMomentum,
  hasEstablishedEngagement,
  isExternalTrendingPost,
  isRisingTrend,
} from "./trending";

test("unobserved Bluesky totals need ten real engagements and handle unknown metrics conservatively", () => {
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

test("recent endorsements earn a short-lived place while the observed pace holds", () => {
  const minute = 60_000;
  const now = Date.now();
  const post = {
    source: "bluesky" as const,
    createdAt: new Date(now - 20 * minute).toISOString(),
    countersObservedAt: now,
    upstreamCounts: { likes: 1, quotes: 1, replies: 0, reposts: 1 },
  };
  expect(isExternalTrendingPost(post)).toBe(true);
  expect(hasEstablishedEngagement(post)).toBe(false);
  expect(isRisingTrend(post, now + 16 * minute)).toBe(false);
  expect(
    isRisingTrend({ ...post, countersObservedAt: now + 2 * minute }, now)
  ).toBe(false);
  expect(isRisingTrend({ ...post, createdAt: "invalid" }, now)).toBe(false);
  expect(
    isRisingTrend(
      { ...post, createdAt: new Date(now + minute).toISOString() },
      now
    )
  ).toBe(false);
  expect(isRisingTrend({ ...post, source: "mastodon" }, now)).toBe(false);
  for (const likes of [0, 0.9, Number.NaN, Infinity]) {
    expect(
      isRisingTrend(
        {
          ...post,
          upstreamCounts: { ...post.upstreamCounts, likes, replies: 100 },
        },
        now
      )
    ).toBe(false);
  }
  const older = {
    ...post,
    createdAt: new Date(now - 3 * 60 * minute).toISOString(),
  };
  expect(isRisingTrend(older, now)).toBe(false);
  expect(
    isRisingTrend(
      {
        ...older,
        upstreamCounts: { ...post.upstreamCounts, likes: 3 },
      },
      now
    )
  ).toBe(true);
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
