import { afterAll, expect, test } from "bun:test";

import { redis } from "@asm/db";
import type { ExternalPost } from "@asm/protocols/contracts";

import {
  cachedDiscoveryHead,
  discoveryCacheKey,
  saveDiscoveryHead,
} from "./discovery-cache";

if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error("Run discovery cache tests with bun run test --integration.");
}

const emptyPage = { cursor: null, items: [], partial: false };

afterAll(() => {
  redis.disconnect();
});

test("expired, malformed, or unavailable cache entries fall back to upstream", async () => {
  const key = discoveryCacheKey("latest", "en", [crypto.randomUUID()]);
  await redis.set(
    key,
    JSON.stringify({ at: Date.now() - 601_000, page: emptyPage })
  );
  expect(await cachedDiscoveryHead(key)).toBeNull();
  await redis.set(key, "invalid json");
  expect(await cachedDiscoveryHead(key)).toBeNull();

  await saveDiscoveryHead(key, populatedPage());
  await redis.client("PAUSE", 300, "ALL");
  try {
    expect(await cachedDiscoveryHead(key)).toBeNull();
  } finally {
    await redis.ping();
  }
  const recovered = await cachedDiscoveryHead(key);
  expect(recovered?.page.items).toHaveLength(1);
});

function populatedPage() {
  const time = new Date().toISOString();
  const post: ExternalPost = {
    author: {
      displayName: "Fixture",
      handle: "fixture.test",
      id: "did:plc:fixture",
      labels: [],
      source: "bluesky",
      upstreamCounts: {},
      url: "https://bsky.app/profile/fixture.test",
    },
    createdAt: time,
    id: "at://did:plc:fixture/app.bsky.feed.post/head",
    indexedAt: time,
    labels: [],
    languages: ["en"],
    media: [],
    revision: "fixture",
    segments: [],
    source: "bluesky",
    text: "Fixture",
    upstreamCounts: { likes: 0, quotes: 0, replies: 0, reposts: 0 },
    url: "https://bsky.app/profile/fixture.test/post/head",
  };
  return { ...emptyPage, items: [post] };
}

test("a populated head gets an expiration and an empty result leaves it intact", async () => {
  const key = discoveryCacheKey("latest", "en", [crypto.randomUUID()]);
  const page = populatedPage();
  await saveDiscoveryHead(key, page);
  const ttl = await redis.ttl(key);
  expect(ttl).toBeGreaterThan(0);
  expect(ttl).toBeLessThanOrEqual(120);
  await saveDiscoveryHead(key, { ...emptyPage, partial: true });
  expect(await cachedDiscoveryHead(key)).toMatchObject({ page });
});

test("deletion during a pending discovery read fences the later cached response", async () => {
  const key = discoveryCacheKey("latest", "en", [crypto.randomUUID()]);
  const page = populatedPage();
  const [{ id }] = page.items;
  const fence = "asm:protocols:{inventory:v2}:invalidated";
  const at = Date.now();
  try {
    await redis.hset(fence, id, at);
    await saveDiscoveryHead(key, page, at - 1);
    expect(await cachedDiscoveryHead(key)).toBeNull();
  } finally {
    await redis.hdel(fence, id);
    await redis.del(key);
  }
});

test("an opted-in head also checks author invalidation in the extended inventory", async () => {
  const key = discoveryCacheKey("latest", "en", [crypto.randomUUID()], true);
  const page = populatedPage();
  const [{ author }] = page.items;
  const fence = "asm:protocols:{inventory:explicit:v2}:invalidated";
  try {
    await saveDiscoveryHead(key, page);
    expect(await cachedDiscoveryHead(key, true)).toMatchObject({ page });
    await redis.hset(fence, author.id, Date.now());
    expect(await cachedDiscoveryHead(key, true)).toBeNull();
  } finally {
    await redis.hdel(fence, author.id);
    await redis.del(key);
  }
});
