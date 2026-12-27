import { afterAll, expect, test } from "bun:test";

import { mastodonInventoryKey } from "@asm/protocols/discovery";
import Redis from "ioredis";

import { createMastodonRefresh } from "./mastodon-inventory";

if (process.env.ASM_TEST_CONTAINERS !== "1" || !process.env.REDIS_URL) {
  throw new Error("Use the isolated integration runner");
}
const redis = new Redis(process.env.REDIS_URL);
const lease = `${mastodonInventoryKey}:lease`;
afterAll(async () => {
  await redis.del(mastodonInventoryKey, lease);
  await redis.quit();
});
test("replicas coalesce public reads and an expired owner cannot replace the newer inventory", async () => {
  const { signal } = new AbortController();
  let calls = 0;
  const start = () =>
    createMastodonRefresh(
      redis,
      signal,
      () => {},
      () => {
        calls += 1;
        return Promise.resolve({ items: [], failed: 0, backoff: 120_000 });
      }
    );
  await Promise.all([start()(), start()()]);
  expect(calls).toBe(1);
  expect(await redis.ttl(lease)).toBeGreaterThan(60);
  expect(await redis.ttl(mastodonInventoryKey)).toBeGreaterThan(0);
  await redis.del(lease);
  const abandoned = createMastodonRefresh(
    redis,
    signal,
    () => {},
    async () => {
      await redis.set(lease, "successor", "EX", 60);
      await redis.set(mastodonInventoryKey, "replacement", "EX", 60);
      return { items: [], failed: 0, backoff: 120_000 };
    }
  );
  await abandoned();
  expect(await redis.get(mastodonInventoryKey)).toBe("replacement");
});
