import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import {
  closePrisma,
  consumeRateLimitSliding,
  markUserOnline,
  PRESENCE_ONLINE_SET,
  PRESENCE_PREFIX,
  PRESENCE_SEEN_PREFIX,
  PRESENCE_SEEN_SET,
  prisma,
  redis,
} from "@asm/db";

import { DEN_PRESENCE_RATE_LIMIT } from "@/lib/messages/den-rate-limit";
import { disposableUsers } from "@/lib/test-support/disposable-users";

const users = disposableUsers("Message presence tests");
const tables = prisma.orm.public;
const rule = DEN_PRESENCE_RATE_LIMIT;
let allUsers: string[];
let reader: string;
let viewer: string | null;
mock.module("@/lib/auth/session", () => ({
  getSessionCheckFromApi: () => ({
    result: viewer ? { user: { id: viewer } } : null,
  }),
  getSessionFromApi: () => (viewer ? { user: { id: viewer } } : null),
}));
const { GET, POST } = await import("./route");
const budget = (id: string) => `ratelimit:${rule.bucket}:${id}:sliding`;

beforeEach(async () => {
  allUsers = await Promise.all(Array.from({ length: 6 }, () => users.create()));
  [reader] = allUsers;
  viewer = reader;
});
afterEach(async () => {
  await redis
    .multi()
    .del(
      ...allUsers.flatMap((id) => [
        `${PRESENCE_PREFIX}${id}`,
        `${PRESENCE_SEEN_PREFIX}${id}`,
        budget(id),
      ])
    )
    .srem(PRESENCE_ONLINE_SET, ...allUsers)
    .srem(PRESENCE_SEEN_SET, ...allUsers)
    .exec();
  await users.clean();
});
afterAll(async () => {
  redis.disconnect();
  await closePrisma();
});

test("requires authentication for reads and heartbeats", async () => {
  viewer = null;
  const [read, heartbeat] = await Promise.all([GET(), POST()]);
  expect([read.status, heartbeat.status]).toEqual([401, 401]);
});

test("shows followed users and followers, with idle status and both block directions enforced", async () => {
  const [, followed, follower, blocked, blockedBy, stranger] = allUsers;
  await Promise.all([
    tables.Follows.createAll([
      { followerId: reader, followingId: followed },
      { followerId: follower, followingId: reader },
      { followerId: reader, followingId: blocked },
      { followerId: blockedBy, followingId: reader },
    ]),
    tables.Blocks.createAll([
      { blockedId: blocked, blockerId: reader },
      { blockedId: reader, blockerId: blockedBy },
    ]),
    ...allUsers.map(markUserOnline),
  ]);
  await redis.del(`${PRESENCE_PREFIX}${follower}`);
  const response = await GET();
  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body.users).toHaveLength(2);
  expect(body.users).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        id: followed,
        isFollowing: true,
        status: "online",
      }),
      expect.objectContaining({
        id: follower,
        isFollowing: false,
        status: "idle",
      }),
    ])
  );
  expect(body.users).not.toContainEqual(
    expect.objectContaining({ id: stranger })
  );
  expect(await redis.zcard(budget(reader))).toBe(0);
});

test("a heartbeat charges only its account and updates both expiring Redis records", async () => {
  const response = await POST();
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ ok: true });
  expect(await redis.ttl(`${PRESENCE_PREFIX}${reader}`)).toBeGreaterThan(30);
  expect(await redis.ttl(`${PRESENCE_SEEN_PREFIX}${reader}`)).toBeGreaterThan(
    70
  );
  expect(await redis.zcard(budget(reader))).toBe(1);
  expect(await redis.zcard(budget(allUsers[1]))).toBe(0);
});

test("a full heartbeat budget rejects the write before creating any presence state", async () => {
  expect(rule.windowSeconds).toBe(60);
  expect(rule.limit).toBeGreaterThanOrEqual(2);
  await Promise.all(
    Array.from({ length: rule.limit }, () =>
      consumeRateLimitSliding({ ...rule, identifier: reader })
    )
  );
  const response = await POST();
  expect(response.status).toBe(429);
  expect(Number(response.headers.get("retry-after"))).toBeGreaterThan(0);
  expect(
    await redis.exists(
      `${PRESENCE_PREFIX}${reader}`,
      `${PRESENCE_SEEN_PREFIX}${reader}`
    )
  ).toBe(0);
  expect(await redis.sismember(PRESENCE_ONLINE_SET, reader)).toBe(0);
  const read = await GET();
  expect(read.status).toBe(200);
});
