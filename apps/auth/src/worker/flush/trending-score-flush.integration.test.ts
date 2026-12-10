import { afterAll, afterEach, beforeAll, expect, spyOn, test } from "bun:test";

import {
  closePrisma,
  computeTrendingScore,
  prisma,
  redis,
  toPrismaDateTime,
} from "@asm/db";
import {
  fetchTrendingSnapshotPage,
  publishTrendingSnapshot,
  TRENDING_SNAPSHOT_GEN_KEY,
  TRENDING_SNAPSHOT_KEY_PREFIX,
} from "@asm/db/recommendation/trending-snapshot";

import { flushTrendingScores } from "./trending-score-flush";

const now = new Date("2000-01-08T00:00:00Z");
const createdAt = new Date("2000-01-07T00:00:00Z");
const users = new Set<string>();
const snapshotKeys = [
  TRENDING_SNAPSHOT_GEN_KEY,
  `${TRENDING_SNAPSHOT_KEY_PREFIX}a`,
  `${TRENDING_SNAPSHOT_KEY_PREFIX}b`,
];
const aura = 5;
const viewCount = 10;
const score = computeTrendingScore({
  aura,
  bookmarkCount: 0,
  commentCount: 0,
  createdAt,
  now,
  viewCount,
});

async function createPosts(count: number, date = createdAt) {
  const userId = crypto.randomUUID();
  users.add(userId);
  await prisma.orm.public.Users.create({
    displayName: userId,
    id: userId,
    username: userId,
  });
  const ids = Array.from(
    { length: count },
    (_, index) => `${userId}-${String(index).padStart(3, "0")}`
  );
  await prisma.orm.public.Posts.createAll(
    ids.map((id) => ({
      aura,
      content: "Trending score fixture",
      createdAt: toPrismaDateTime(date),
      id,
      rankedViewCount: viewCount,
      userId,
      viewCount: 50_000,
    }))
  );
  return ids;
}

beforeAll(() => {
  if (process.env.ASM_TEST_CONTAINERS !== "1") {
    throw new Error(
      "Run trending score tests with bun run test --integration."
    );
  }
});

afterEach(async () => {
  if (process.env.ASM_TEST_CONTAINERS !== "1") {
    return;
  }
  await redis.del(...snapshotKeys);
  if (users.size > 0) {
    await prisma.orm.public.Users.where((user) =>
      user.id.in([...users])
    ).deleteAndCount();
    users.clear();
  }
});

afterAll(async () => {
  redis.disconnect();
  await closePrisma();
});

test("updates a partial batch and publishes the real result when no snapshot exists", async () => {
  const ids = await createPosts(2);
  const [outside] = await createPosts(1, new Date("1999-12-31T23:59:59.999Z"));

  expect(await flushTrendingScores(undefined, now)).toEqual({
    batches: 1,
    postsUpdated: 2,
    publishedToSnapshot: 2,
  });
  const persisted = await prisma.orm.public.Posts.select("trendingScore")
    .where((post) => post.id.in(ids))
    .all();
  expect(persisted).toHaveLength(2);
  for (const post of persisted) {
    expect(post.trendingScore).toBeCloseTo(score);
  }
  expect(
    await prisma.orm.public.Posts.select("trendingScore")
      .where({ id: outside })
      .first()
  ).toEqual({ trendingScore: 0 });
  const page = await fetchTrendingSnapshotPage({ pageSize: 10 });
  expect(page?.entries.map(({ id }) => id)).toEqual(ids);
});

test("paginates 501 real posts across the cursor and publishes every score", async () => {
  const ids = await createPosts(501);
  expect(await flushTrendingScores(undefined, now)).toEqual({
    batches: 2,
    postsUpdated: 501,
    publishedToSnapshot: 501,
  });
  const active = await redis.get(TRENDING_SNAPSHOT_GEN_KEY);
  expect(
    await redis.zrevrange(`${TRENDING_SNAPSHOT_KEY_PREFIX}${active}`, 0, -1)
  ).toEqual(ids);
  const last = await prisma.orm.public.Posts.select("trendingScore")
    .where({ id: ids[500] })
    .first();
  expect(last?.trendingScore).toBeCloseTo(score);
});

test("an empty window leaves the previous Redis generation active", async () => {
  await publishTrendingSnapshot([{ id: "previous", score: 10 }]);
  expect(await flushTrendingScores(undefined, now)).toEqual({
    batches: 0,
    postsUpdated: 0,
    publishedToSnapshot: 0,
  });
  const page = await fetchTrendingSnapshotPage({ pageSize: 10 });
  expect(page?.entries).toEqual([{ id: "previous", score: 10 }]);
});

test("retries a rolled-back score update before publishing", async () => {
  const [id] = await createPosts(1);
  const transaction = spyOn(prisma, "transaction").mockRejectedValueOnce(
    Object.assign(new Error("deadlock detected"), { sqlState: "40P01" })
  );
  try {
    const result = await flushTrendingScores(undefined, now);
    expect(result.publishedToSnapshot).toBe(1);
    expect(transaction).toHaveBeenCalledTimes(2);
    expect(await prisma.orm.public.Posts.first({ id })).toMatchObject({
      trendingScore: score,
    });
  } finally {
    transaction.mockRestore();
  }
});
test("database scores persist when Redis rejects an invalid pointer type", async () => {
  const [id] = await createPosts(1);
  await redis.del(TRENDING_SNAPSHOT_GEN_KEY);
  await redis.lpush(TRENDING_SNAPSHOT_GEN_KEY, "wrong type");
  expect(await flushTrendingScores(undefined, now)).toEqual({
    batches: 1,
    postsUpdated: 1,
    publishedToSnapshot: 0,
  });
  const persisted = await prisma.orm.public.Posts.select("trendingScore")
    .where({ id })
    .first();
  expect(persisted?.trendingScore).toBeCloseTo(score);
});
