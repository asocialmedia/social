import { expect, test } from "bun:test";

import { cacheRedis } from "@asm/db";

import { readOpens, recordOpen } from "./opens";
import { parseFeed } from "./parser";

test.skipIf(process.env.ASM_TEST_CONTAINERS !== "1")(
  "daily opens deduplicate visitors and expire",
  async () => {
    const [story] = parseFeed(
      "bbc",
      `<rss><channel><item><title>Test</title><link>https://example.org/${crypto.randomUUID()}</link></item></channel></rss>`
    );
    const daily = `asm:world:{opens-${new Date().toISOString().slice(0, 10)}}`;
    const counter = `${daily}:${story.key}`;
    try {
      expect(await recordOpen(story.key, "one")).toBe(1);
      expect(await recordOpen(story.key, "one")).toBe(1);
      expect(await recordOpen(story.key, "two")).toBe(2);
      expect(await readOpens([story])).toEqual({ [story.key]: 2 });
      expect(await cacheRedis.ttl(counter)).toBeGreaterThan(0);
      expect(await cacheRedis.ttl(daily)).toBeGreaterThan(0);
    } finally {
      await cacheRedis.del(counter);
      await cacheRedis.hdel(daily, story.key);
    }
  }
);
