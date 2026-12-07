import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  test,
} from "bun:test";

import { redis } from "../../redis";
import * as snapshot from "./trending-snapshot";

const pointer = snapshot.TRENDING_SNAPSHOT_GEN_KEY;
const firstKey = `${snapshot.TRENDING_SNAPSHOT_KEY_PREFIX}a`;
const secondKey = `${snapshot.TRENDING_SNAPSHOT_KEY_PREFIX}b`;

afterAll(() => redis.disconnect());

beforeEach(async () => {
  await redis.del(firstKey, secondKey);
  await redis.set(pointer, "a");
});

afterEach(async () => {
  await redis.del(pointer, firstKey, secondKey);
});

describe("trending snapshots in Redis", () => {
  test("replaces the shadow generation, ranks ties and assigns a TTL", async () => {
    await redis.zadd(secondKey, 99, "old");
    expect(
      await snapshot.publishTrendingSnapshot([
        { id: "p-tie-2", score: 9 },
        { id: "p-top", score: 20 },
        { id: "p-tie-1", score: 9 },
      ])
    ).toBe(3);

    expect(await redis.get(pointer)).toBe("b");
    expect(await redis.ttl(secondKey)).toBeGreaterThan(0);
    expect(await redis.zrevrange(secondKey, 0, -1)).toEqual([
      "p-top",
      "p-tie-1",
      "p-tie-2",
    ]);
  });

  test("alternates generations while existing cursors keep their snapshot", async () => {
    await snapshot.publishTrendingSnapshot([
      { id: "p-high", score: 9 },
      { id: "p-mid", score: 4.5 },
      { id: "p-lower", score: 2 },
    ]);
    expect(await redis.get(pointer)).toBe("b");
    const firstPage = await snapshot.fetchTrendingSnapshotPage({
      pageSize: 20,
    });
    expect(firstPage?.entries.map(({ id }) => id)).toEqual([
      "p-high",
      "p-mid",
      "p-lower",
    ]);
    const mid = firstPage?.entries[1];
    if (!mid) {
      throw new Error("Missing middle cursor entry");
    }

    await snapshot.publishTrendingSnapshot([{ id: "new", score: 10 }]);
    expect(await redis.get(pointer)).toBe("a");
    const cursorRaw = snapshot.encodeTrendingCursor({
      generation: "b",
      postId: mid.id,
      score: mid.score,
    });

    const page = await snapshot.fetchTrendingSnapshotPage({
      cursorRaw,
      pageSize: 20,
    });
    expect(page?.entries.map(({ id }) => id)).toEqual(["p-lower"]);
    expect(page?.generation).toBe("b");
  });

  test("leaves the pointer and the published data in place for an empty window", async () => {
    await redis.zadd(firstKey, 9.5, "p-top", 3, "p-next");
    expect(await snapshot.publishTrendingSnapshot([])).toBe(0);
    expect(await redis.get(pointer)).toBe("a");
    expect(
      await snapshot.fetchTrendingSnapshotPage({ pageSize: 20 })
    ).toMatchObject({
      entries: [
        { id: "p-top", score: 9.5 },
        { id: "p-next", score: 3 },
      ],
      generation: "a",
    });
  });

  test("falls back for missing, expired, malformed or empty snapshot windows", async () => {
    expect(
      await snapshot.fetchTrendingSnapshotPage({ pageSize: 20 })
    ).toBeNull();
    await redis.zadd(firstKey, 10, "post");
    expect(
      await snapshot.fetchTrendingSnapshotPage({
        cursorRaw: "some-legacy-post-id",
        pageSize: 20,
      })
    ).toBeNull();
    const cursorRaw = snapshot.encodeTrendingCursor({
      generation: "b",
      postId: "p-expired",
      score: 2,
    });
    expect(
      await snapshot.fetchTrendingSnapshotPage({ cursorRaw, pageSize: 20 })
    ).toBeNull();
    await redis.del(pointer);
    expect(
      await snapshot.fetchTrendingSnapshotPage({ pageSize: 20 })
    ).toBeNull();
  });

  test("flags possiblyMore when the fetch hits its overfetch limit", async () => {
    const entries = Array.from({ length: 40 }, (_, index) => ({
      id: `p${index}`,
      score: 100 - index,
    }));
    await snapshot.publishTrendingSnapshot(entries);
    const limited = await snapshot.fetchTrendingSnapshotPage({ pageSize: 20 });
    expect(limited?.entries).toHaveLength(40);
    expect(limited?.possiblyMore).toBe(true);

    await snapshot.publishTrendingSnapshot(entries.slice(0, 30));
    const shorter = await snapshot.fetchTrendingSnapshotPage({ pageSize: 20 });
    expect(shorter?.possiblyMore).toBe(false);
  });
});
