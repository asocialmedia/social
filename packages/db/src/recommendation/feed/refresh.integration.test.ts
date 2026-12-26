import { expect, test } from "bun:test";

import { redis, stateRedis } from "../../redis";
import { preparationKey } from "./feed-service";
import {
  closeFeedRefresh,
  wakeActiveFeeds,
  refreshBudget,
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
        registerFeedActivity(options, ["Rust"]),
        registerFeedActivity(options, ["Rust"]),
      ])
    ).toEqual([true, true]);
    await closeFeedRefresh();
    expect(JSON.parse((await redis.hget(job, "data")) ?? "null")).toEqual({
      scope,
    });
    expect(await stateRedis.ttl(key)).toBeGreaterThan(0);
    const ready = Promise.withResolvers<boolean>();
    const advanced = Promise.withResolvers<boolean>();
    let calls = 0;
    startFeedRefreshWorker((request) => {
      calls += 1;
      expect(request.userId).toBe(options.userId);
      expect(request.cursor).toBeUndefined();
      if (calls === 2) {
        advanced.resolve(true);
      }
      ready.resolve(true);
      return Promise.resolve(true);
    });
    await ready.promise;
    await Bun.sleep(100);
    const costKey = "rec:refresh:slot-ms:v1";
    expect(await stateRedis.ttl(costKey)).toBeGreaterThan(0);
    await stateRedis.set(costKey, "20000", "EX", 60);
    expect(
      await registerFeedActivity({ ...options, userId: crypto.randomUUID() })
    ).toBe(false);
    expect(await registerFeedActivity(options, ["Rust"])).toBe(true);
    expect(calls).toBe(1);
    const config = {
      ASM_FEED_REFRESH: "1",
      ASM_SCHEDULER_URL: "http://127.0.0.1:1",
      ASM_SCHEDULER_TOKEN: "test",
    };
    const previous = { ...process.env };
    try {
      Object.assign(process.env, config);
      await Bun.sleep(6200);
      await wakeActiveFeeds(["music"]);
      expect(await stateRedis.get("rec:refresh:wake")).toBeNull();
      await Promise.all([
        wakeActiveFeeds(["#rust"]),
        wakeActiveFeeds(["rust"]),
      ]);
      await advanced.promise;
      expect(calls).toBe(2);
    } finally {
      for (const name of Object.keys(config)) {
        const value = previous[name];
        if (value === undefined) {
          Reflect.deleteProperty(process.env, name);
        } else {
          process.env[name] = value;
        }
      }
      await stateRedis.del("rec:refresh:wake");
    }
  } finally {
    await closeFeedRefresh();
    await stateRedis.del(key, "rec:refresh:slot-ms:v1");
    await stateRedis.zrem("rec:refresh:active", scope);
    await redis.zrem("bull:asm-feed-refresh-v1:delayed", scope);
    await redis.del(job);
  }
}, 15_000);

test("admission leaves room for bursts and bounds operator overrides", () => {
  expect(refreshBudget(undefined, 1)).toEqual({ rate: 2, scopes: 40 });
  expect(refreshBudget("33", 2)).toEqual({ rate: 4, scopes: 80 });
  expect(refreshBudget("32", 2)).toEqual({ rate: 32, scopes: 512 });
});
