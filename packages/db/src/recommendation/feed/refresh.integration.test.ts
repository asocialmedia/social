import { expect, test } from "bun:test";

import { redis, stateRedis } from "../../redis";
import { preparationKey } from "./feed-service";
import {
  closeFeedRefresh,
  registerFeedActivity,
  startFeedRefreshWorker,
} from "./refresh";

if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error("Run with isolated Redis");
}

test("a queued refresh survives producer exit, coalesces requests and keeps profiles out of job data", async () => {
  const options = {
    userId: crypto.randomUUID(),
    cursor: "fyp.post.20.123",
    pageSize: 20,
  };
  const scope = preparationKey(options).slice(-64);
  const key = `rec:refresh:${scope}`;
  const job = `bull:asm-feed-refresh-v1:${scope}`;
  try {
    expect(
      await registerFeedActivity({
        ...options,
        networkProfile: { authorWeights: {}, tagWeights: {} },
      })
    ).toBe(false);
    expect(
      await Promise.all([
        registerFeedActivity(options),
        registerFeedActivity(options),
      ])
    ).toEqual([true, true]);
    await closeFeedRefresh();
    expect(JSON.parse((await redis.hget(job, "data")) ?? "null")).toEqual({
      scope,
    });
    expect(await stateRedis.ttl(key)).toBeGreaterThan(0);
    const ready = Promise.withResolvers<boolean>();
    let calls = 0;
    startFeedRefreshWorker((request) => {
      calls += 1;
      expect(request.userId).toBe(options.userId);
      expect(request.cursor).toBeUndefined();
      ready.resolve(true);
      return Promise.resolve(true);
    });
    await ready.promise;
    expect(calls).toBe(1);
  } finally {
    await closeFeedRefresh();
    await stateRedis.del(key);
    await stateRedis.zrem("rec:refresh:active", scope);
    await redis.zrem("bull:asm-feed-refresh-v1:delayed", scope);
    await redis.del(job);
  }
}, 10_000);
