import { expect, test } from "bun:test";
import { once } from "node:events";

import Redis from "ioredis";

import { createRedisRateLimitStore } from "./redis-store";

const url = process.env.AUTH_TEST_REDIS_URL;
test.skipIf(!url)(
  "shared hit totals survive a disconnected replica, reconnect and bucket rollover",
  async () => {
    if (!url) {
      throw new Error("Missing test Redis");
    }
    const options = { enableOfflineQueue: false, lazyConnect: true };
    const first = new Redis(url, options);
    const second = new Redis(url, options);
    const key = `anon:${crypto.randomUUID()}`;
    const now = 60_000 * Math.floor(Date.now() / 60_000);
    const a = createRedisRateLimitStore(() => first);
    const b = createRedisRateLimitStore(() => second);
    try {
      await Promise.all([first.connect(), second.connect()]);
      await a.hit(key, 60_000, 2, now);
      expect(await b.hit(key, 60_000, 2, now + 1)).toMatchObject({
        hit: false,
      });
      second.disconnect();
      expect(await b.hit(key, 60_000, 2, now + 2)).toMatchObject({ hit: true });
      if (second.status !== "end") {
        await once(second, "end");
      }
      await second.connect();
      expect(await second.get(`authsec:${key}:${now / 60_000}`)).toBe("2");
      expect(await b.hit(key, 60_000, 2, now + 3)).toMatchObject({ hit: true });
      expect(await b.hit(key, 60_000, 2, now + 60_000)).toMatchObject({
        hit: false,
      });
    } finally {
      first.disconnect();
      second.disconnect();
    }
  }
);
