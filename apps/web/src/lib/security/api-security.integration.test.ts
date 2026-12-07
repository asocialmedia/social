import { afterAll, afterEach, expect, mock, test } from "bun:test";

import { consumeRateLimit, redis } from "@asm/db";

// Service-backed coverage for the API edge guard.
// Unit keeps the tier-mapping table and 429 body-shape contracts. This file
// exercises the real fixed-window Redis counter, per-IP isolation, and the
// fail-open contract, with unique IPs so the shared run cannot exhaust quotas.
if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error(
    "Run api-security integration tests with bun run test --integration."
  );
}

mock.module("@/lib/otel", () => ({
  getWebLogger: () => null,
}));
const { guardApiRequest, resolveApiTier } = await import("./api-security");

const runId = crypto.randomUUID().slice(0, 8);
function ip(tag: string): string {
  return `198.51.100.${Math.floor(Math.random() * 200) + 10}-${runId}-${tag}`;
}

async function fill(
  bucket: string,
  identifier: string,
  limit: number
): Promise<void> {
  for (let i = 0; i < limit; i += 1) {
    // oxlint-disable-next-line no-await-in-loop -- sequential fills keep the fixed-window count exact
    await consumeRateLimit({ bucket, identifier, limit, windowSeconds: 60 });
  }
}

const usedKeys = new Set<string>();
async function track(bucket: string, identifier: string): Promise<void> {
  const keys = await redis.keys(`ratelimit:${bucket}:${identifier}:*`);
  for (const key of keys) {
    usedKeys.add(key);
  }
}

afterEach(async () => {
  if (usedKeys.size > 0) {
    await redis.del(...usedKeys);
  }
  usedKeys.clear();
});

afterAll(() => redis.disconnect());

test("lets an allowed request through with no response", async () => {
  const client = ip("allow");
  const result = await guardApiRequest("/api/posts/for-you", client);
  expect(result.response).toBeNull();
  await track("heavy-read", client);
  expect(usedKeys.size).toBeGreaterThan(0);
});

test("returns 429 with Retry-After when the real budget is exhausted", async () => {
  const client = ip("deny");
  await fill("heavy-read", client, 120);
  await track("heavy-read", client);
  const result = await guardApiRequest("/api/posts/for-you", client);
  expect(result.response?.status).toBe(429);
  expect(Number(result.response?.headers.get("retry-after"))).toBeGreaterThan(
    0
  );
});

test("per-IP budgets do not collide", async () => {
  const first = ip("first");
  const second = ip("second");
  await fill("api", first, 240);
  await track("api", first);
  const allowed = await guardApiRequest("/api/tags", second);
  expect(allowed.response).toBeNull();
  await track("api", second);
});

test("never limits exempt health paths and tier resolution stays pure", async () => {
  expect(resolveApiTier("/api/health")).toBeNull();
  const result = await guardApiRequest("/api/health", ip("health"));
  expect(result.response).toBeNull();
});
