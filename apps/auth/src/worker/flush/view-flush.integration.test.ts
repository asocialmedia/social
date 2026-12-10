import { afterAll, afterEach, beforeEach, expect, spyOn, test } from "bun:test";

import { closePrisma, POST_VIEWS_KEY_PREFIX, prisma, redis } from "@asm/db";

import { flushViewDeltas } from "./view-flush";

let userId: string;
let postId: string;

beforeEach(async () => {
  userId = crypto.randomUUID();
  postId = crypto.randomUUID();
  await prisma.orm.public.Users.create({
    aura: 10,
    displayName: userId,
    id: userId,
    username: userId,
  });
  await prisma.orm.public.Posts.create({
    aura: 5,
    content: "View flush fixture",
    id: postId,
    lastAwardedViewCount: 40,
    userId,
    viewCount: 40,
  });
});

afterEach(async () => {
  await redis.del(`${POST_VIEWS_KEY_PREFIX}${postId}`);
  await prisma.orm.public.Users.where({ id: userId }).deleteAndCount();
});

afterAll(async () => {
  redis.disconnect();
  await closePrisma();
});

test("flushes counters and keeps old Redis counts display-only under concurrent reads", async () => {
  const key = `${POST_VIEWS_KEY_PREFIX}${postId}`;
  const missing = crypto.randomUUID();
  const missingKey = `${POST_VIEWS_KEY_PREFIX}${missing}`;
  await redis.mset(key, "12", missingKey, "7");

  const flushes = await Promise.all([
    flushViewDeltas([postId, postId, missing]),
    flushViewDeltas([postId]),
  ]);
  expect(flushes.reduce((sum, result) => sum + result.flushedPosts, 0)).toBe(1);
  expect(flushes.reduce((sum, result) => sum + result.auraAwarded, 0)).toBe(0);
  expect(await redis.mget(key, missingKey)).toEqual([null, null]);
  expect(
    await prisma.orm.public.Posts.where({ id: postId }).first()
  ).toMatchObject({
    aura: 5,
    lastAwardedViewCount: 40,
    viewCount: 52,
  });
  expect(
    await prisma.orm.public.Users.where({ id: userId }).first()
  ).toMatchObject({ aura: 10 });
  expect(await prisma.orm.public.AuraLogs.where({ postId }).all()).toEqual([]);
});

test("retries a rolled-back transaction with the captured Redis delta", async () => {
  await redis.set(`${POST_VIEWS_KEY_PREFIX}${postId}`, "12");
  const transaction = spyOn(prisma, "transaction").mockRejectedValueOnce(
    Object.assign(new Error("deadlock detected"), { sqlState: "40P01" })
  );
  try {
    expect(await flushViewDeltas([postId])).toMatchObject({ flushedPosts: 1 });
    expect(transaction).toHaveBeenCalledTimes(2);
    expect(await prisma.orm.public.Posts.first({ id: postId })).toMatchObject({
      viewCount: 52,
    });
  } finally {
    transaction.mockRestore();
  }
});
