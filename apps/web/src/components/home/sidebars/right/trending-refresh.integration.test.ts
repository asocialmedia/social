import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import { closePrisma, prisma, rawExecute, redis } from "@asm/db";

import {
  fetchBlueskyTrendingTopics,
  getTrendingFeed,
} from "./trending-actions";

if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error(
    "Run trending refresh integration tests with bun run test --integration."
  );
}

const cacheKey = "trending:bluesky:topics:v3";
const originalFetch = globalThis.fetch;
const originalNow = Date.now;
let now = originalNow();

function useUpstream(handler: () => Promise<Response>) {
  globalThis.fetch = Object.assign(handler, {
    preconnect: originalFetch.preconnect,
  });
}

beforeEach(async () => {
  now += 2 * 60 * 60_000;
  Date.now = () => now;
  await redis.del(cacheKey);
});

afterEach(async () => {
  globalThis.fetch = originalFetch;
  Date.now = originalNow;
  await redis.del(cacheKey);
});

afterAll(async () => {
  redis.disconnect();
  await closePrisma();
});

test("keeps the local snapshot after a Redis miss and honors upstream retry-after", async () => {
  const fetcher = mock(() =>
    Promise.resolve(Response.json({ topics: [{ topic: "software" }] }))
  );
  useUpstream(fetcher);
  const saved = await fetchBlueskyTrendingTopics();
  expect(saved).toHaveLength(1);
  expect(await redis.get(cacheKey)).toBe(
    JSON.stringify({ at: now, topics: saved })
  );
  const ttl = await redis.ttl(cacheKey);
  expect(ttl).toBeGreaterThan(0);
  expect(ttl).toBeLessThanOrEqual(3600);
  await redis.del(cacheKey);

  fetcher.mockResolvedValue(
    new Response(null, { headers: { "retry-after": "30" }, status: 429 })
  );
  now += 6 * 60_000;
  expect(await fetchBlueskyTrendingTopics(true)).toEqual(saved);
  expect(await fetchBlueskyTrendingTopics(true)).toEqual(saved);
  expect(fetcher).toHaveBeenCalledTimes(2);

  now += 30_000;
  fetcher.mockResolvedValue(Response.json({ topics: [] }));
  expect(await fetchBlueskyTrendingTopics(true)).toEqual([]);
  expect(fetcher).toHaveBeenCalledTimes(3);
});

test("reports an upstream outage and rejects when the native sources also time out", async () => {
  useUpstream(() => Promise.resolve(new Response(null, { status: 503 })));
  const partial = await getTrendingFeed(true);
  expect(partial.unavailable).toEqual(["bluesky"]);
  expect(partial.items).not.toContainEqual(
    expect.objectContaining({ source: "bluesky" })
  );

  const lock = await Bun.file(
    `${import.meta.dir}/fixtures/lock-trending-sources.sql`
  ).text();
  await prisma.transaction(async (blocker) => {
    await rawExecute(lock, [], blocker);
    await expect(getTrendingFeed(true)).rejects.toThrow(
      "Trending sources are unavailable"
    );
  });
});

test("a successful empty upstream refresh has no unavailable sources", async () => {
  useUpstream(() => Promise.resolve(Response.json({ topics: [] })));
  const feed = await getTrendingFeed(true);
  expect(feed.unavailable).toEqual([]);
  expect(feed.items).not.toContainEqual(
    expect.objectContaining({ source: "bluesky" })
  );
});

test("serves the retained Redis snapshot while one refresh is pending", async () => {
  const topic = {
    displayName: "Software",
    source: "bluesky",
    topic: "software",
    type: "bluesky_topic",
  };
  await redis.set(
    cacheKey,
    JSON.stringify({ at: now - 6 * 60_000, topics: [topic] }),
    "EX",
    3600
  );
  const upstream = Promise.withResolvers<Response>();
  const fetcher = mock(() => upstream.promise);
  useUpstream(fetcher);
  try {
    expect(await fetchBlueskyTrendingTopics()).toEqual([topic]);
    expect(fetcher).toHaveBeenCalledTimes(1);
  } finally {
    upstream.resolve(Response.json({ topics: [] }));
  }
  expect(await fetchBlueskyTrendingTopics(true)).toEqual([]);
  expect(fetcher).toHaveBeenCalledTimes(1);
});

test("one transient trending gateway response can recover without poisoning the snapshot", async () => {
  const upstream = mock(() =>
    Promise.resolve(Response.json({ topics: [{ topic: "recovered" }] }))
  );
  upstream.mockResolvedValueOnce(new Response(null, { status: 502 }));
  useUpstream(upstream);
  expect(await fetchBlueskyTrendingTopics()).toMatchObject([
    { topic: "recovered" },
  ]);
  expect(upstream).toHaveBeenCalledTimes(2);
});
