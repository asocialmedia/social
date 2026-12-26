import { afterAll, afterEach, expect, mock, test } from "bun:test";

import { externalMediaSafetyInput, redis } from "@asm/db";
import type { ExternalPost } from "@asm/protocols/contracts";

import {
  discoveryCacheKey,
  saveDiscoveryHead,
} from "@/lib/protocols/discovery-cache";

if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error(
    "Run guest discovery cache tests with bun run test --integration."
  );
}
mock.module("server-only", () => ({}));
const { getGuestBlueskyFeed } = await import("./guest-bluesky-feed");
const keys = new Set<string>();

function key(locale: string) {
  const id = discoveryCacheKey("latest", locale, []);
  keys.add(id);
  return id;
}

function publish(locale: string, items: ExternalPost[]) {
  return saveDiscoveryHead(key(locale), {
    cursor: null,
    items,
    partial: false,
  });
}

afterEach(async () => {
  if (keys.size) {
    await redis.del(...keys);
  }
  keys.clear();
});
afterAll(() => redis.disconnect());

const post: ExternalPost = {
  author: {
    displayName: "Public author",
    handle: "public.test",
    id: "did:plc:public",
    labels: [],
    source: "bluesky",
    upstreamCounts: {},
    url: "https://bsky.app/profile/did:plc:public",
  },
  createdAt: new Date().toISOString(),
  id: "at://did:plc:public/app.bsky.feed.post/123",
  indexedAt: new Date().toISOString(),
  labels: [],
  languages: ["en"],
  media: [],
  revision: "revision",
  segments: [{ text: "Public conversation" }],
  source: "bluesky",
  text: "Public conversation",
  upstreamCounts: { likes: 15, quotes: 0, replies: 0, reposts: 0 },
  url: "https://bsky.app/profile/did:plc:public/post/123",
};

test("public initial HTML cannot serialize viewer state or observation tokens", async () => {
  const privateState = {
    amplifications: 1,
    amplified: true,
    bookmarked: true,
    comments: 1,
  };
  const items = [
    {
      ...post,
      asm: privateState,
      networkRecommendationToken: "private-receipt",
      quote: {
        ...post,
        asm: privateState,
        networkRecommendationToken: "quoted-receipt",
      },
    },
  ];
  await publish("en-IN", items);
  const result = await getGuestBlueskyFeed("en-IN");
  expect(result).toHaveLength(1);
  expect(result[0]?.asm).toBeUndefined();
  expect(result[0]?.networkRecommendationToken).toBeUndefined();
  expect(result[0]?.quote?.asm).toBeUndefined();
  expect(result[0]?.quote?.networkRecommendationToken).toBeUndefined();
  expect(items[0]?.asm?.bookmarked).toBe(true);
  expect(await redis.ttl(key("en-IN"))).toBeGreaterThan(0);
});

test("guest HTML applies label, quoted-author and real Redis media verdicts", async () => {
  const mediaPost: ExternalPost = {
    ...post,
    media: [
      {
        alt: "",
        type: "image",
        url: `https://example.test/images/${crypto.randomUUID()}.png`,
      },
    ],
  };
  const items = [
    { ...post, labels: ["!no-unauthenticated"] },
    {
      ...post,
      quote: { ...post, author: { ...post.author, labels: ["!takedown"] } },
    },
    { ...post, text: "Adults-only 18+ conversation" },
    { ...post, id: `${post.id}-safe` },
    mediaPost,
  ];
  const { key: verdict } = externalMediaSafetyInput(mediaPost);
  keys.add(verdict);
  await redis.set(verdict, "explicit", "EX", 60);
  await publish("en", items);
  const restricted = await getGuestBlueskyFeed("en");
  expect(restricted.map(({ id }) => id)).toEqual([`${post.id}-safe`]);
  await redis.set(verdict, "safe", "EX", 60);
  const available = await getGuestBlueskyFeed("en");
  expect(available.map(({ id }) => id)).toEqual([`${post.id}-safe`, post.id]);
});

test("cold, invalid and unavailable cache data leave the native feed available", async () => {
  expect(await getGuestBlueskyFeed("en")).toEqual([]);
  await redis.set(key("en"), "{invalid cache", "EX", 60);
  expect(await getGuestBlueskyFeed("en")).toEqual([]);
  await redis.del(key("en"));
  await redis.hset(key("en"), "invalid", "type");
  expect(await getGuestBlueskyFeed("en")).toEqual([]);
});

test("the guest preview excludes expired candidates from an otherwise valid cache", async () => {
  const items = [
    post,
    {
      ...post,
      createdAt: new Date(Date.now() - 93 * 86_400_000).toISOString(),
      id: "at://did:plc:public/app.bsky.feed.post/expired",
    },
  ];
  await publish("en", items);
  const result = await getGuestBlueskyFeed("en");
  expect(result.map((item) => item.id)).toEqual([post.id]);
});

test("a stalled Redis server cannot hold initial rendering indefinitely", async () => {
  await publish("en", [post]);
  await redis.call("CLIENT", "PAUSE", "1200", "ALL");
  const started = performance.now();
  try {
    expect(await getGuestBlueskyFeed("en")).toEqual([]);
    expect(performance.now() - started).toBeLessThan(1000);
  } finally {
    await redis.call("CLIENT", "UNPAUSE");
  }
});
