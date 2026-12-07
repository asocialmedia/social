import { afterAll, afterEach, expect, mock, test } from "bun:test";

import { closePrisma, consumeRateLimit, redis } from "@asm/db";

// Service-backed coverage for GET recommendations trending.
// Unit keeps interest-merge and topic-filter pure logic. This file proves the
// route against real PG context, real Redis cache/rate-limit, and a stubbed
// Bluesky fetch (external boundary) with unique guest IPs.
if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error(
    "Run recommendations trending integration tests with bun run test --integration."
  );
}

const runId = crypto.randomUUID().slice(0, 8);

const originalFetch = globalThis.fetch;

let viewer: string | null = null;

mock.module("server-only", () => ({}));
mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => (viewer ? { user: { id: viewer } } : null),
}));
const { GET } = await import("./route");

function stubFetch(): void {
  globalThis.fetch = Object.assign(
    () => Promise.resolve(Response.json({ topics: [] })),
    { preconnect: originalFetch.preconnect }
  );
}

function call(ip: string): Promise<Response> {
  return GET(
    new Request("http://localhost/api/recommendations/trending", {
      headers: { "cf-connecting-ip": ip },
    })
  );
}

afterEach(async () => {
  globalThis.fetch = originalFetch;
  viewer = null;
  const keys = await redis.keys("ratelimit:sidebar-trending:*");
  const ours = keys.filter((key) => key.includes(runId));
  if (ours.length > 0) {
    await redis.del(...ours);
  }
});

afterAll(async () => {
  redis.disconnect();
  await closePrisma();
});

test("serves a trending page for a guest with stubbed upstream", async () => {
  stubFetch();
  const response = await call("198.51.100.7");
  expect(response.status).toBe(200);
  const body = (await response.json()) as { items?: unknown[] };
  expect(body.items).toBeDefined();
});

test("429s a saturated account from real Redis", async () => {
  stubFetch();
  viewer = `trending-${runId}-${crypto.randomUUID().slice(0, 6)}`;
  for (let i = 0; i < 30; i += 1) {
    // oxlint-disable-next-line no-await-in-loop -- sequential fills keep the fixed-window count exact
    await consumeRateLimit({
      bucket: "sidebar-trending",
      identifier: viewer,
      limit: 30,
      windowSeconds: 60,
    });
  }
  const response = await call("198.51.100.7");
  expect(response.status).toBe(429);
});
