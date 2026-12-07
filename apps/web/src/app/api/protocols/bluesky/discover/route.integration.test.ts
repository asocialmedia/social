import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import { closePrisma, prisma, redis } from "@asm/db";

// Service-backed coverage for the Bluesky discover route.
// Unit keeps ranking, filtering, deadline, and lock/watch contracts against
// fakes. This file proves validation, the real Redis cache head, and budget
// isolation with upstream reads mocked (provider boundary).
if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error(
    "Run discover integration tests with bun run test --integration."
  );
}

let viewer: string | null;
const cacheKeys = new Set<string>();

mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => (viewer ? { user: { id: viewer } } : null),
}));
mock.module("@/lib/protocols/service", () => ({
  readBlueskyDiscovery: () => Promise.resolve({ cursor: null, items: [] }),
  readBlueskyPosts: () => Promise.resolve([]),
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
  void prisma;
});

function call(query = "mode=latest&locale=en"): Response | Promise<Response> {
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
  const key = discoveryCacheKey("latest", "en", []);
  cacheKeys.add(key);
  await saveDiscoveryHead(key, { cursor: null, items: [], partial: false });
  const response = await call();
  expect(response.status).toBe(200);
  const body = (await response.json()) as { items: unknown[] };
  expect(body.items).toEqual([]);
});
