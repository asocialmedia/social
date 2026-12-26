import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import { closePrisma, prisma, redis, saveNetworkPreferences } from "@asm/db";
import { defaultNetworkPreferences } from "@asm/protocols/discovery";

import { discoveryTopics } from "@/lib/protocols/recommendations";
import { networkFeedContext } from "@/lib/recommendations/network-context";

// Service-backed coverage for the Bluesky discover route.
// Unit keeps ranking, filtering, deadline, and lock/watch contracts against
// fakes. This file proves validation, the real Redis cache head, and budget
// isolation with upstream reads mocked (provider boundary).
if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error(
    "Run discover integration tests with bun run test --integration."
  );
}

const locale = "en-NZ";
let viewer: string | null;
const upstream = mock(() =>
  Promise.reject(new Error("Unexpected upstream fetch"))
);
const stamp = new Date().toISOString();
const cachedPost = {
  author: {
    displayName: "Cached author",
    handle: "cached.test",
    id: "did:plc:cached",
    labels: [],
    source: "bluesky",
    upstreamCounts: {},
    url: "https://bsky.app/profile/cached.test",
  },
  createdAt: stamp,
  id: "at://did:plc:cached/app.bsky.feed.post/seeded",
  indexedAt: stamp,
  labels: [],
  languages: ["en"],
  media: [],
  revision: "cache-revision",
  segments: [{ text: "A Redis fixture" }],
  source: "bluesky",
  text: "A Redis fixture",
  upstreamCounts: { likes: 15, quotes: 0, replies: 0, reposts: 0 },
  url: "https://bsky.app/profile/cached.test/post/seeded",
};
const cacheKeys = new Set<string>();

mock.module("server-only", () => ({}));
mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => (viewer ? { user: { id: viewer } } : null),
}));
const nextServer = await import("next/server");
mock.module("next/server", () => ({ ...nextServer, after: () => {} }));
const protocolService = await import("@/lib/protocols/service");
mock.module("@/lib/protocols/service", () => ({
  ...protocolService,
  readBlueskyDiscovery: upstream,
  readBlueskyPosts: () => Promise.resolve([]),
}));
const db = await import("@asm/db");
const loadStates = mock(db.externalPostStates);
mock.module("@asm/db", () => ({ ...db, externalPostStates: loadStates }));
const observation = await import("@/lib/recommendations/network-observation");
const signReceipt = mock(observation.signNetworkObservation);
mock.module("@/lib/recommendations/network-observation", () => ({
  ...observation,
  signNetworkObservation: signReceipt,
}));
const { GET } = await import("./route");
const { discoveryCacheKey, saveDiscoveryHead } =
  await import("@/lib/protocols/discovery-cache");

beforeEach(() => {
  viewer = null;
});

afterEach(async () => {
  if (cacheKeys.size > 0) {
    await redis.del(...cacheKeys);
  }
  cacheKeys.clear();
});

afterAll(async () => {
  redis.disconnect();
  await closePrisma();
});

function call(
  query = `mode=latest&locale=${locale}`
): Response | Promise<Response> {
  return GET(
    new Request(`http://localhost/api/protocols/bluesky/discover?${query}`)
  );
}

test("rejects invalid locale and content before touching services", async () => {
  const badLocale = await call("mode=latest&locale=xx-invalid-!!");
  expect(badLocale.status).toBe(400);
  const badContent = await call("mode=latest&locale=en&content=nope");
  expect(badContent.status).toBe(400);
});

test("serves a seeded Redis head without calling upstream", async () => {
  const key = discoveryCacheKey("latest", locale, []);
  cacheKeys.add(key);
  await saveDiscoveryHead(key, {
    cursor: null,
    items: [cachedPost],
    partial: false,
  });
  const response = await call();
  expect(response.status).toBe(200);
  const body = (await response.json()) as { items: unknown[] };
  expect(body.items).toEqual([expect.objectContaining({ id: cachedPost.id })]);
  expect(upstream).not.toHaveBeenCalled();
});

test("an explicitly selected stored profile reads its own Redis discovery head", async () => {
  const userId = crypto.randomUUID();
  const profileId = crypto.randomUUID();
  await prisma.orm.public.Users.create({
    displayName: "Discovery fixture",
    id: userId,
    username: userId,
  });
  try {
    await saveNetworkPreferences(
      userId,
      {
        ...defaultNetworkPreferences(),
        profiles: [
          { id: "default", interests: ["gardening"], name: "Default" },
          { id: profileId, interests: ["astronomy"], name: "Astronomy" },
        ],
      },
      0
    );
    const context = await networkFeedContext(userId, profileId);
    const topics = discoveryTopics(
      context.profile,
      context.selected.interests,
      context.topicScope
    );
    expect(topics).toContain("astronomy");
    expect(topics).not.toContain("gardening");
    const key = discoveryCacheKey("personalized", locale, topics);
    cacheKeys.add(key);
    const item = {
      ...cachedPost,
      segments: [{ text: "Astronomy observers photographed a new nebula" }],
      text: "Astronomy observers photographed a new nebula",
    };
    await saveDiscoveryHead(key, {
      cursor: null,
      items: [item],
      partial: false,
    });
    viewer = userId;
    upstream.mockClear();
    const response = await call(
      `mode=personalized&locale=${locale}&profile=${profileId}`
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.items).toEqual([expect.objectContaining({ id: item.id })]);
    expect(upstream).not.toHaveBeenCalled();
    expect(body.items[0].networkRecommendationToken).toBeString();
    loadStates.mockRejectedValueOnce(new Error("engagement read unavailable"));
    signReceipt.mockImplementationOnce(() => {
      throw new Error("receipt unavailable");
    });
    const degraded = await call(
      `mode=personalized&locale=${locale}&profile=${profileId}`
    );
    expect(degraded.status).toBe(200);
    const page = await degraded.json();
    expect(page.items).toEqual([expect.objectContaining({ id: item.id })]);
    expect(page.items[0].networkRecommendationToken).toBeUndefined();
    expect(page.items[0].asm).toBeUndefined();
  } finally {
    await prisma.orm.public.Users.where({ id: userId }).deleteAndCount();
  }
});
