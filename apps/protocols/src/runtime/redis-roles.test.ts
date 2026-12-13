import { expect, test } from "bun:test";

import { readConfig } from "./config";

test("coordinator keeps queues, checkpoints and read cache separate", () => {
  const env = {
    REDIS_URL: "redis://queue",
    REDIS_STATE_URL: "redis://state",
    REDIS_CACHE_URL: "rediss://cache",
  };
  expect(readConfig(env)).toMatchObject({
    redisUrl: env.REDIS_URL,
    stateRedisUrl: env.REDIS_STATE_URL,
    cacheRedisUrl: env.REDIS_CACHE_URL,
  });
  expect(
    readConfig({ REDIS_URL: env.REDIS_URL }).stateRedisUrl
  ).toBeUndefined();
  expect(() =>
    readConfig({ ...env, REDIS_STATE_URL: "https://state" })
  ).toThrow("Redis roles");
  expect(() => readConfig({ REDIS_CACHE_URL: "redis://cache" })).toThrow(
    "Redis roles"
  );
});
