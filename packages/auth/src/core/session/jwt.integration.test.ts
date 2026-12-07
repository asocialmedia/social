import { afterAll, afterEach, expect, test } from "bun:test";

import { jwtSessionCache, redis } from "@asm/db";

// Service-backed coverage for the JWT validation cache.
// Unit keeps sign/verify, header extraction, and missing-sub contracts with a
// mocked cache. This file proves the Redis round-trip with unique token
// hashes so the shared run cannot collide.
if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error(
    "Run jwt cache integration tests with bun run test --integration."
  );
}

const { cacheJWTValidation, getCachedJWTValidation, invalidateCachedJWT } =
  await import("./jwt");

const seen = new Set<string>();

afterEach(async () => {
  for (const hash of seen) {
    // oxlint-disable-next-line no-await-in-loop -- cleanup is sequential by design
    await redis.del(`session:cache:${hash}`);
  }
  seen.clear();
});

afterAll(() => redis.disconnect());

test("stores and retrieves a validated session by token hash", async () => {
  const token = `jwt-${crypto.randomUUID()}`;
  const hash = jwtSessionCache.createTokenHash(token);
  seen.add(hash);
  await cacheJWTValidation(token, {
    email: "cache@example.test",
    email_verified: true,
    exp: Math.floor(Date.now() / 1000) + 3600,
    sub: `user-${crypto.randomUUID()}`,
  });
  const cached = await getCachedJWTValidation(token);
  expect(cached?.session.token).toBe(token);
  expect(await redis.exists(`session:cache:${hash}`)).toBe(1);
});

test("invalidate removes the cached session", async () => {
  const token = `jwt-${crypto.randomUUID()}`;
  const hash = jwtSessionCache.createTokenHash(token);
  seen.add(hash);
  await cacheJWTValidation(token, {
    email: "cache@example.test",
    email_verified: true,
    exp: Math.floor(Date.now() / 1000) + 3600,
    sub: `user-${crypto.randomUUID()}`,
  });
  await invalidateCachedJWT(token);
  expect(await getCachedJWTValidation(token)).toBeNull();
});
