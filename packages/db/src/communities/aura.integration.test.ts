import { afterAll, describe, expect, test } from "bun:test";

import { redis } from "../redis";
import {
  invalidateCommunityCreationAggregates,
  invalidateCommunityPopulationAggregates,
  invalidateCommunityPostAggregates,
  invalidateCommunityStats,
} from "./aura";

afterAll(() => redis.disconnect());

async function expectInvalidated(
  keys: string[],
  invalidate: () => Promise<void>
) {
  const cacheKeys = keys.flatMap((key) => [key, `${key}:stale`]);
  const generationKeys = keys.map((key) => `${key}:gen`);
  const initialGenerations = await redis.mget(...generationKeys);
  try {
    await Promise.all(
      cacheKeys.map((key) => redis.set(key, "fixture", "EX", 30))
    );
    await invalidate();
    expect(await redis.mget(...cacheKeys)).toEqual(cacheKeys.map(() => null));
    expect(await redis.mget(...generationKeys)).toEqual(
      initialGenerations.map((generation) => String(Number(generation) + 1))
    );
  } finally {
    await redis.del(...cacheKeys, ...generationKeys);
  }
}

describe("community aggregate invalidation", () => {
  test("drops the community's own stats and stale fallback", async () => {
    const communityId = crypto.randomUUID();
    await expectInvalidated([`community:stats:${communityId}`], () =>
      invalidateCommunityStats(communityId)
    );
  });

  test("a population change drops the member totals and rankings", async () => {
    await expectInvalidated(
      [
        "community:discovery-stats",
        "community:sections",
        "community:top-by-population",
      ],
      invalidateCommunityPopulationAggregates
    );
  });

  test("creation drops category counts and aggregate rankings", async () => {
    await expectInvalidated(
      [
        "community:category-counts",
        "community:discovery-stats",
        "community:sections",
        "community:top-by-aura",
      ],
      invalidateCommunityCreationAggregates
    );
  });

  test("post changes drop post aggregates and retain community category counts", async () => {
    const categoryCounts = "community:category-counts";
    try {
      await redis.set(categoryCounts, "fixture", "EX", 30);
      await expectInvalidated(
        [
          "community:discovery-stats",
          "community:top-by-aura",
          "community:most-active-category",
        ],
        invalidateCommunityPostAggregates
      );
      expect(await redis.get(categoryCounts)).toBe("fixture");
    } finally {
      await redis.del(categoryCounts);
    }
  });
});
