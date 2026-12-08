import { afterAll, afterEach, expect, mock, test } from "bun:test";

import { redis } from "@asm/db";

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

const usedKeys = new Set<string>();

async function exhaust(
  bucket: string,
  identifier: string,
  limit: number
): Promise<void> {
  const window = Math.floor(Date.now() / 60_000);
  // Seed both windows so the test also works across a minute boundary.
  const keys = [window, window + 1].map(
    (index) => `ratelimit:${bucket}:${identifier}:${index}`
  );
  await Promise.all(
    keys.map((key) => {
      usedKeys.add(key);
      return redis.set(key, limit, "EX", 120);
    })
  );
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
  const keys = await redis.keys(`ratelimit:heavy-read:${client}:*`);
  for (const key of keys) {
    usedKeys.add(key);
  }
  expect(keys).toHaveLength(1);
  const [key] = keys;
  if (!key) {
    throw new Error("The API guard did not charge the heavy-read bucket");
  }
  expect(await redis.get(key)).toBe("1");
  const ttl = await redis.ttl(key);
  expect(ttl).toBeGreaterThan(0);
  expect(ttl).toBeLessThanOrEqual(61);
});

test("returns 429 with Retry-After when the real budget is exhausted", async () => {
  const client = ip("deny");
  await exhaust("heavy-read", client, 120);
  const result = await guardApiRequest("/api/posts/for-you", client);
  expect(result.response?.status).toBe(429);
  expect(Number(result.response?.headers.get("retry-after"))).toBeGreaterThan(
    0
  );
  expect(
    Number(result.response?.headers.get("retry-after"))
  ).toBeLessThanOrEqual(60);
});

test("per-IP budgets do not collide", async () => {
  const first = ip("first");
  const second = ip("second");
  await exhaust("api", first, 240);
  const allowed = await guardApiRequest("/api/tags", second);
  expect(allowed.response).toBeNull();
  const keys = await redis.keys(`ratelimit:api:${second}:*`);
  for (const key of keys) {
    usedKeys.add(key);
  }
  expect(keys).toHaveLength(1);
});

test("never charges exempt health paths", async () => {
  const client = ip("health");
  expect(resolveApiTier("/api/health")).toBeNull();
  const result = await guardApiRequest("/api/health", client);
  expect(result.response).toBeNull();
  expect(await redis.keys(`ratelimit:*:${client}:*`)).toHaveLength(0);
});

test("throttled images return empty responses that cannot be cached", async () => {
  const client = ip("images");
  await exhaust("media", client, 600);

  const responses = await Promise.all(
    [
      "/api/users/avatar/user123/image",
      "/api/media/cmt123",
      "/api/link-preview/image",
    ].map((path) => guardApiRequest(path, client))
  );
  for (const { response } of responses) {
    expect(response?.status).toBe(429);
    expect(response?.headers.get("content-type")).toBeNull();
    expect(response?.headers.get("cache-control")).toBe("no-store");
    // oxlint-disable-next-line no-await-in-loop -- read each response after checking its headers
    expect(await response?.text()).toBe("");
  }
});

test("throttled profile metadata returns an uncached JSON response", async () => {
  const client = ip("metadata");
  await exhaust("api", client, 240);
  const { response } = await guardApiRequest(
    "/api/users/avatar/user123",
    client
  );

  expect(response?.status).toBe(429);
  expect(response?.headers.get("content-type")).toBe("application/json");
  expect(response?.headers.get("cache-control")).toBe("no-store");
  expect(await response?.json()).toEqual({
    error: "Too many requests. Please slow down.",
  });
});
