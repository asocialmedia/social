import { afterAll, expect, test } from "bun:test";

import {
  closePrisma,
  computeTrendingScore,
  prisma,
  toPrismaDateTime,
} from "@asm/db";

import { syncTrendingScores } from "./sync-trending-scores";

if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error(
    "Run trending score maintenance tests with bun run test --integration."
  );
}
const tables = prisma.orm.public;
const stamp = new Date(Date.now() + 60_000);
const root = `zz-trending-${crypto.randomUUID()}`;
const ids = ["anchor", "first", "gust", "second"].map(
  (name) => `${root}-${name}`
);
const [anchor, first, gust, second] = ids;
const userIds = ["author", "reader", "other"].map((name) => `${root}-${name}`);
const [author, reader, other] = userIds;

afterAll(async () => {
  try {
    await tables.Posts.where((post) =>
      post.userId.in(userIds)
    ).deleteAndCount();
    await tables.Users.where((user) => user.id.in(userIds)).deleteAndCount();
  } finally {
    await closePrisma();
  }
});

test("updates the resumed batch from real PostgreSQL relations without overwriting Gusts or the anchor", async () => {
  await tables.Users.createAll(
    userIds.map((id) => ({ displayName: id, id, username: id }))
  );
  await tables.Posts.createAll(
    [
      { id: anchor, trendingScore: 100 },
      { aura: 4, id: first, viewCount: 20 },
      { id: gust, isGust: true, trendingScore: 200 },
      { aura: 3, id: second, viewCount: 10 },
    ].map((post) => ({
      content: "Score fixture",
      createdAt: toPrismaDateTime(stamp),
      userId: author,
      ...post,
    }))
  );
  await Promise.all([
    tables.Bookmarks.createAll([
      { postId: first, userId: reader },
      { postId: first, userId: other },
      { postId: second, userId: reader },
    ]),
    tables.Comments.createAll([
      { content: "Comment", postId: first, userId: reader },
      { content: "Comment", postId: second, userId: reader },
      { content: "Comment", postId: second, userId: other },
    ]),
  ]);
  expect(await syncTrendingScores({ resumeAfterId: anchor })).toEqual({
    batches: 1,
    postsUpdated: 2,
  });
  const score = (id: string) =>
    tables.Posts.where({ id }).select("trendingScore").first();
  expect(await score(first)).toEqual({
    trendingScore: computeTrendingScore({
      aura: 4,
      bookmarkCount: 2,
      commentCount: 1,
      createdAt: stamp,
      viewCount: 20,
    }),
  });
  expect(await score(second)).toEqual({
    trendingScore: computeTrendingScore({
      aura: 3,
      bookmarkCount: 1,
      commentCount: 2,
      createdAt: stamp,
      viewCount: 10,
    }),
  });
  expect(await score(anchor)).toEqual({ trendingScore: 100 });
  expect(await score(gust)).toEqual({ trendingScore: 200 });
});
