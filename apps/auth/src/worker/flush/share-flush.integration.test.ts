import { afterAll, afterEach, beforeEach, expect, test } from "bun:test";

import { closePrisma, prisma, redis } from "@asm/db";

import { flushShareDeltas } from "./share-flush";

let userId: string;
let postId: string;

function shares(platform: string) {
  return `share:stats:${postId}:${platform}`;
}

function clicks(platform: string) {
  return `share:clicks:${postId}:${platform}`;
}

beforeEach(async () => {
  userId = crypto.randomUUID();
  postId = crypto.randomUUID();
  await prisma.orm.public.Users.create({
    aura: 20,
    displayName: userId,
    id: userId,
    username: userId,
  });
  await prisma.orm.public.Posts.create({
    content: "Share flush fixture",
    id: postId,
    userId,
  });
});

afterEach(async () => {
  await redis.del(
    shares("twitter"),
    clicks("twitter"),
    shares("reddit"),
    clicks("reddit")
  );
  await prisma.orm.public.Users.where({ id: userId }).deleteAndCount();
});

afterAll(async () => {
  redis.disconnect();
  await closePrisma();
});

test("creates, updates, and atomically consumes buffered counters", async () => {
  const twitter = { platform: "twitter", postId };
  await redis.mset(shares("twitter"), "3", clicks("twitter"), "2");
  expect(await flushShareDeltas([twitter])).toBe(1);
  expect(
    await prisma.orm.public.ShareStats.where(twitter).first()
  ).toMatchObject({ clicks: 2, shares: 3 });
  expect(await redis.mget(shares("twitter"), clicks("twitter"))).toEqual([
    null,
    null,
  ]);

  await redis.mset(shares("twitter"), "4", clicks("twitter"), "5");
  const results = await Promise.all([
    flushShareDeltas([twitter]),
    flushShareDeltas([twitter]),
  ]);
  expect(results.toSorted()).toEqual([0, 1]);
  expect(
    await prisma.orm.public.ShareStats.where(twitter).first()
  ).toMatchObject({ clicks: 7, shares: 7 });
  expect(await prisma.orm.public.AuraLogs.where({ postId }).all()).toEqual([]);
});

test("concurrent platform flushes preserve totals and pay out a crossing once", async () => {
  await redis.mset(shares("twitter"), "15", shares("reddit"), "15");
  await Promise.all([
    flushShareDeltas([{ platform: "twitter", postId }]),
    flushShareDeltas([{ platform: "reddit", postId }]),
  ]);

  const totals = await prisma.orm.public.ShareStats.where({ postId }).all();
  expect(totals).toHaveLength(2);
  expect(totals.reduce((sum, entry) => sum + entry.shares, 0)).toBe(30);
  expect(
    await prisma.orm.public.Posts.where({ id: postId }).first()
  ).toMatchObject({ lastAwardedShareCount: 30 });
  expect(
    await prisma.orm.public.Users.where({ id: userId }).first()
  ).toMatchObject({ aura: 30 });
  expect(
    await prisma.orm.public.AuraLogs.where({ postId }).all()
  ).toMatchObject([
    {
      _type: "SHARE_MILESTONE",
      amount: 10,
      issuerId: userId,
      targetUserId: userId,
    },
  ]);
});
