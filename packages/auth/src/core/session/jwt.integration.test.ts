import { afterAll, afterEach, expect, test } from "bun:test";
import { createHash } from "node:crypto";

import { redis, SESSION_CACHE_KEY_PREFIX, SESSION_CACHE_TTL } from "@asm/db";

if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error(
    "Run jwt cache integration tests with bun run test --integration."
  );
}

const {
  cacheJWTValidation,
  createJWTValidationCacheKey,
  getCachedJWTValidation,
  invalidateCachedJWT,
} = await import("./jwt");

const keys = new Set<string>();

afterEach(async () => {
  if (keys.size > 0) {
    await redis.del(...keys);
  }
  keys.clear();
});

afterAll(() => redis.disconnect());

test("stores and retrieves a validated session by token hash", async () => {
  const token = `jwt-${crypto.randomUUID()}`;
  const expectedHash = createHash("sha256")
    .update(token)
    .digest("hex")
    .slice(0, 16);
  const key = `${SESSION_CACHE_KEY_PREFIX}${expectedHash}`;
  keys.add(key);
  const userId = `user-${crypto.randomUUID()}`;
  const exp = Math.floor(Date.now() / 1000) + 3600;
  expect(createJWTValidationCacheKey(token)).toBe(expectedHash);
  expect(await getCachedJWTValidation(token)).toBeNull();

  await cacheJWTValidation(token, {
    email: "cache@example.test",
    email_verified: true,
    exp,
    sub: userId,
  });
  const cached = await getCachedJWTValidation(token);
  expect(cached).toMatchObject({
    session: {
      expiresAt: new Date(exp * 1000),
      id: expect.any(String),
      token,
      userId,
    },
    user: {
      createdAt: expect.any(Date),
      email: "cache@example.test",
      emailVerified: true,
      id: userId,
      name: "",
      updatedAt: expect.any(Date),
      username: "",
    },
  });
  const ttl = await redis.ttl(key);
  expect(ttl).toBeGreaterThan(0);
  expect(ttl).toBeLessThanOrEqual(SESSION_CACHE_TTL);
});

test("invalidate removes the cached session", async () => {
  const token = `jwt-${crypto.randomUUID()}`;
  const key = `${SESSION_CACHE_KEY_PREFIX}${createJWTValidationCacheKey(token)}`;
  keys.add(key);
  await cacheJWTValidation(token, {
    email: "cache@example.test",
    email_verified: true,
    exp: Math.floor(Date.now() / 1000) + 3600,
    sub: `user-${crypto.randomUUID()}`,
  });
  expect(await redis.exists(key)).toBe(1);
  await invalidateCachedJWT(token);
  expect(await redis.exists(key)).toBe(0);
  expect(await getCachedJWTValidation(token)).toBeNull();
});
