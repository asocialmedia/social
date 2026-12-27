import { afterAll, expect, test } from "bun:test";
import { createHash } from "node:crypto";

import { cacheRedis } from "@asm/db";

import { readTrendGrowth, recordTrendGrowth } from "./trend-growth";

if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error("Trend growth tests require disposable Redis.");
}

afterAll(() => cacheRedis.disconnect());

test("only new observed highs earn growth, never cursor replays, rollbacks or edits", async () => {
  const now = Date.now();
  const id = `at://private-${crypto.randomUUID()}/app.bsky.feed.post/example`;
  const revision = crypto.randomUUID();
  const key = `asm:{bluesky-growth:v1}:${createHash("sha256")
    .update(JSON.stringify([id, revision]))
    .digest("hex")
    .slice(0, 4)}`;
  const sample = (likes: number, replies = 0) => ({
    id,
    revision,
    upstreamCounts: { likes, replies, reposts: 0, quotes: 0 },
  });
  const initial = sample(20);
  const rising = sample(52);
  try {
    await recordTrendGrowth(cacheRedis, [
      { ...initial, countersObservedAt: now - 600_000 },
    ]);
    expect(await readTrendGrowth(cacheRedis, [initial], now)).toEqual(
      new Map()
    );
    await recordTrendGrowth(cacheRedis, [
      { ...sample(20, 80_000), countersObservedAt: now - 360_000 },
    ]);
    expect(await readTrendGrowth(cacheRedis, [initial], now)).toEqual(
      new Map()
    );
    await Promise.all(
      Array.from({ length: 6 }, () =>
        recordTrendGrowth(cacheRedis, [
          { ...rising, countersObservedAt: now - 300_000 },
        ])
      )
    );
    const first = await readTrendGrowth(cacheRedis, [rising], now);
    expect(first.get(id)).toBeGreaterThan(0);
    expect(first.get(id)).toBeLessThan(1.5);
    const stored = await cacheRedis.get(key);
    expect(stored).not.toContain(id);
    expect(stored).not.toContain(revision);
    expect(await cacheRedis.ttl(key)).toBeLessThanOrEqual(1501);
    await recordTrendGrowth(cacheRedis, [
      { ...sample(4), countersObservedAt: now - 200_000 },
    ]);
    await recordTrendGrowth(cacheRedis, [
      { ...sample(9999), countersObservedAt: now - 301_000 },
    ]);
    await recordTrendGrowth(cacheRedis, [
      { ...rising, countersObservedAt: now },
    ]);
    expect(await cacheRedis.get(key)).toBe(stored);
    expect(await readTrendGrowth(cacheRedis, [rising], now)).toEqual(first);
    expect(await readTrendGrowth(cacheRedis, [initial], now)).toEqual(
      new Map()
    );
    expect(
      await readTrendGrowth(
        cacheRedis,
        [{ ...rising, revision: "edited" }],
        now
      )
    ).toEqual(new Map());
    expect(
      await readTrendGrowth(cacheRedis, [rising], now + 1_801_000)
    ).toEqual(new Map());
    await recordTrendGrowth(cacheRedis, [
      { ...sample(54), countersObservedAt: now },
    ]);
    const next = await readTrendGrowth(cacheRedis, [sample(54)], now);
    expect(next.get(id)).toBeLessThan(first.get(id) ?? 0);
    await cacheRedis.set(key, "malformed", "EX", 1);
    expect(await readTrendGrowth(cacheRedis, [rising], now)).toEqual(new Map());
  } finally {
    await cacheRedis.del(key);
  }
});

test("a mixed-age page records only genuinely observed growth", async () => {
  const now = Date.now();
  const posts = Array.from({ length: 4 }, (_, index) => ({
    id: `mixed-age-test-${index}`,
    revision: "v1",
    upstreamCounts: { likes: 10, replies: 0, quotes: 0, reposts: 0 },
    countersObservedAt: now - 90_000,
  }));
  await recordTrendGrowth(cacheRedis, posts);
  const times = [undefined, now - 60_000, now + 90_000, now];
  const updated = posts.map((p, i) => ({
    ...p,
    upstreamCounts: { ...p.upstreamCounts, likes: 25 },
    countersObservedAt: times[i],
  }));
  await recordTrendGrowth(cacheRedis, updated);
  const growth = await readTrendGrowth(cacheRedis, updated, now);
  expect([...growth.keys()]).toEqual([posts[3].id]);
});
