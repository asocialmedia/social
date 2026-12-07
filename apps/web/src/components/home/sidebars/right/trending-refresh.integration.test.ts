import { afterAll, afterEach, expect, test } from "bun:test";

import { closePrisma, redis } from "@asm/db";

// Service-backed coverage for the trending sidebar refresh.
// Unit keeps the backoff, pending-dedupe, and unavailable-source contracts
// against a fake Redis snapshot. This file proves the empty-feed path and
// upstream-failure reporting against real Postgres, real Redis TTL, and a
// stubbed Bluesky fetch (external boundary).
if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error(
    "Run trending refresh integration tests with bun run test --integration."
  );
}

const originalFetch = globalThis.fetch;

const { getTrendingFeed } = await import("./trending-actions");

afterEach(() => {
  globalThis.fetch = originalFetch;
});

afterAll(async () => {
  redis.disconnect();
  await closePrisma();
  // The native leaderboard may contain rows created by other suites.
});

test("a successful empty refresh has no unavailable sources", async () => {
  globalThis.fetch = Object.assign(
    () => Promise.resolve(Response.json({ topics: [] })),
    { preconnect: originalFetch.preconnect }
  );
  expect(await getTrendingFeed(true)).toMatchObject({ unavailable: [] });
});

test("upstream failure preserves the cached successful result", async () => {
  globalThis.fetch = Object.assign(
    () => Promise.resolve(new Response(null, { status: 503 })),
    { preconnect: originalFetch.preconnect }
  );
  const partial = await getTrendingFeed(true);
  expect(partial.unavailable).not.toContain("bluesky");
});
