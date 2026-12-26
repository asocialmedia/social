import { afterAll, afterEach, beforeEach, expect, test } from "bun:test";

import {
  closePrisma,
  prisma,
  redis,
  toPrismaDateTime,
  userCache,
} from "@asm/db";
import { z } from "zod";

import { adminRouter } from "./index";

if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error("Run admin tests with bun run test --integration.");
}

const tables = prisma.orm.public;
const ids = new Set<string>();
let actor: string;
let target: string;
let peer: string;
const analyticsKey = "admin:analytics:30d";
const DAY = 86_400_000;
const analytics = z.object({
  oauthBreakdown: z.array(
    z.object({ count: z.number(), provider: z.string() })
  ),
  overview: z.object({
    activeUsers: z.number(),
    newUsers: z.number(),
    totalAura: z.number(),
    totalPosts: z.number(),
    totalUsers: z.number(),
    verificationRate: z.number(),
    verifiedUsers: z.number(),
  }),
  topUsersByAura: z.array(
    z.object({ aura: z.number(), id: z.string() }).passthrough()
  ),
  userActivityByHour: z.array(
    z.object({ count: z.number(), hour: z.number() })
  ),
});
type UserCreate = Parameters<typeof tables.Users.create>[0];

async function createUser(fields: Partial<UserCreate> = {}) {
  const id = crypto.randomUUID();
  await tables.Users.create({
    displayName: "Admin integration fixture",
    email: `${id}@example.test`,
    id,
    username: id,
    ...fields,
  });
  ids.add(id);
  return id;
}

beforeEach(async () => {
  [actor, target, peer] = await Promise.all([
    createUser(),
    createUser(),
    createUser(),
  ]);
});
afterEach(async () => {
  await tables.Users.where((row) => row.id.in([...ids])).deleteAndCount();
  ids.clear();
  await redis.del(analyticsKey);
});
afterAll(async () => {
  redis.disconnect();
  await closePrisma();
});

function caller() {
  return adminRouter.createCaller({
    req: new Request("http://localhost/api/trpc"),
    resHeaders: new Headers(),
    session: { id: crypto.randomUUID(), userId: actor },
    user: { id: actor, role: "admin" },
  } as Parameters<typeof adminRouter.createCaller>[0]);
}

const getRole = async (id: string) => {
  const user = await tables.Users.first({ id });
  return user?.role;
};
const makeAdmin = () =>
  tables.Users.where({ id: actor }).updateFirst({ role: "admin" });

function bulk(role: "admin" | "user", ...userIds: string[]) {
  return caller().bulkUpdateUsers({
    action: "updateRole",
    data: { role },
    userIds,
  });
}

test("cached admin detail cannot reveal a deleted email", async () => {
  await userCache.setUserDetail(target, { email: "old@example.test" });
  await tables.Users.where({ id: target }).updateFirst({
    accountDeletionAcceptedAt: toPrismaDateTime(new Date()),
    email: null,
  });
  expect(await caller().getUser({ userId: target })).toMatchObject({
    email: null,
  });
  await userCache.invalidateAllUserCaches(target);
});

test("single and bulk removal preserve comment authors and skip only ineligible users", async () => {
  const post = await tables.Posts.create({
    userId: actor,
    content: "Discussion",
  });
  try {
    await tables.Comments.create({
      userId: target,
      postId: post.id,
      content: "Keep",
    });
    const admin = caller();
    await expect(admin.removeUser({ userId: target })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    expect(
      await admin.bulkUpdateUsers({
        action: "deleteUsers",
        data: {},
        userIds: [target, peer],
      })
    ).toMatchObject({ affectedCount: 1 });
    expect(await getRole(target)).toBe("user");
    expect(await getRole(peer)).toBeUndefined();
  } finally {
    await tables.Posts.where({ id: post.id }).deleteAndCount();
  }
});

test("rejects a second promotion through either single or bulk changes", async () => {
  await makeAdmin();
  const admin = caller();
  await expect(
    admin.setRole({ role: "admin", userId: target })
  ).rejects.toMatchObject({ code: "CONFLICT" });
  await expect(bulk("admin", target)).rejects.toMatchObject({
    code: "CONFLICT",
  });
  expect(await getRole(actor)).toBe("admin");
  expect(await getRole(target)).toBe("user");
});

test("rejects demoting the last admin through each mutation", async () => {
  await makeAdmin();
  const admin = caller();
  await expect(
    admin.setRole({ role: "user", userId: actor })
  ).rejects.toMatchObject({ code: "CONFLICT" });
  await expect(
    admin.updateUser({ data: { role: "user" }, userId: actor })
  ).rejects.toMatchObject({ code: "CONFLICT" });
  await expect(bulk("user", actor, target)).rejects.toMatchObject({
    code: "CONFLICT",
  });
  expect(await getRole(actor)).toBe("admin");
});

test("can promote a user when no admin exists, and bulk changes may target non-admins", async () => {
  const admin = caller();
  await admin.setRole({ role: "admin", userId: target });
  expect(await getRole(target)).toBe("admin");
  expect(await bulk("user", peer)).toMatchObject({
    affectedCount: 1,
    success: true,
  });
  expect(await getRole(peer)).toBe("user");
  expect(await getRole(target)).toBe("admin");
});

test("rejects multi-user bulk promotion without updating any row", async () => {
  await expect(bulk("admin", target, peer)).rejects.toMatchObject({
    code: "CONFLICT",
  });
  expect(await Promise.all([getRole(target), getRole(peer)])).toEqual([
    "user",
    "user",
  ]);
});

test("concurrent promotions leave exactly one persisted admin and report a conflict", async () => {
  const admin = caller();
  const outcomes = await Promise.allSettled(
    [target, peer].map((userId) => admin.setRole({ role: "admin", userId }))
  );
  expect(outcomes).toEqual(
    expect.arrayContaining([
      { status: "fulfilled", value: { success: true } },
      {
        reason: expect.objectContaining({ code: "CONFLICT" }),
        status: "rejected",
      },
    ])
  );
  const roles = await Promise.all([getRole(target), getRole(peer)]);
  expect(roles.toSorted()).toEqual(["admin", "user"]);
});

test("aggregates providers, recent activity, and overview from PostgreSQL and caches the result", async () => {
  const admin = caller();
  await redis.del(analyticsKey);
  const baseline = analytics.parse(
    await admin.getAnalytics({ timeframe: "30d" })
  );
  await redis.del(analyticsKey);
  const recent = new Date(Date.now() - 2 * DAY);
  recent.setUTCHours(9, 15, 0, 0);
  const nextHour = new Date(recent.getTime() + 3_600_000);
  const [first, second, third, fourth] = await Promise.all([
    createUser({
      aura: 50,
      emailVerified: true,
      googleId: crypto.randomUUID(),
    }),
    createUser({
      aura: 20,
      emailVerified: true,
      googleId: crypto.randomUUID(),
    }),
    createUser({
      aura: 20,
      createdAt: toPrismaDateTime(new Date(Date.now() - 60 * DAY)),
      redditId: crypto.randomUUID(),
    }),
    createUser({
      aura: 10,
      createdAt: toPrismaDateTime(new Date(Date.now() - 60 * DAY)),
    }),
  ]);
  await Promise.all([
    tables.Posts.createAll(
      [first, first, second, third, fourth].map((userId) => ({
        content: "Analytics post",
        userId,
      }))
    ),
    tables.Sessions.createAll(
      [recent, nextHour, nextHour].map((createdAt) => ({
        createdAt: toPrismaDateTime(createdAt),
        expiresAt: toPrismaDateTime(new Date(Date.now() + DAY)),
        token: crypto.randomUUID(),
        userId: first,
      }))
    ),
  ]);
  const result = analytics.parse(
    await admin.getAnalytics({ timeframe: "30d" })
  );
  expect(result.overview).toEqual({
    activeUsers: baseline.overview.activeUsers + 1,
    newUsers: baseline.overview.newUsers + 2,
    totalAura: baseline.overview.totalAura + 100,
    totalPosts: baseline.overview.totalPosts + 5,
    totalUsers: baseline.overview.totalUsers + 4,
    verificationRate: Math.round(
      ((baseline.overview.verifiedUsers + 2) /
        (baseline.overview.totalUsers + 4)) *
        100
    ),
    verifiedUsers: baseline.overview.verifiedUsers + 2,
  });
  for (const [provider, delta] of [
    ["email", 1],
    ["google", 2],
    ["reddit", 1],
  ] as const) {
    const before = baseline.oauthBreakdown.find(
      (item) => item.provider === provider
    );
    expect(result.oauthBreakdown).toContainEqual({
      count: (before?.count ?? 0) + delta,
      provider,
    });
  }
  for (const [hour, delta] of [
    [9, 1],
    [10, 2],
  ]) {
    const before = baseline.userActivityByHour.find(
      (item) => item.hour === hour
    );
    expect(result.userActivityByHour).toContainEqual({
      count: (before?.count ?? 0) + delta,
      hour,
    });
  }
  expect(result.topUsersByAura).toContainEqual(
    expect.objectContaining({ aura: 50, id: first })
  );
  expect(await userCache.getAnalytics("30d")).toEqual(result);
  expect(await admin.getAnalytics({ timeframe: "30d" })).toEqual(result);
});

test("groups registrations by date in ascending order", async () => {
  const admin = caller();
  const baseline = await admin.getRegistrationTrends({ days: 7 });
  const first = new Date(Date.now() - 4 * DAY);
  const second = new Date(Date.now() - 2 * DAY);
  await Promise.all(
    [second, first, second].map((createdAt) =>
      createUser({
        createdAt: toPrismaDateTime(createdAt),
      })
    )
  );
  const expected = new Map(baseline.map(({ count, date }) => [date, count]));
  for (const value of [first, second, second]) {
    const date = value.toISOString().slice(0, 10);
    expected.set(date, (expected.get(date) ?? 0) + 1);
  }
  expect(await admin.getRegistrationTrends({ days: 7 })).toEqual(
    [...expected.entries()].toSorted().map(([date, count]) => ({ count, date }))
  );
});

test("persists badge grants and revocations and invalidates the Redis detail cache", async () => {
  const admin = caller();
  await userCache.setUserDetail(target, { fixture: true });
  expect(
    await admin.setBadge({ badge: "dev", grant: true, userId: target })
  ).toEqual({ changed: true, success: true });
  expect(await tables.Users.first({ id: target })).toMatchObject({
    badges: ["dev"],
  });
  expect(await userCache.getUserDetail(target)).toBeNull();
  expect(
    await admin.setBadge({ badge: "dev", grant: false, userId: target })
  ).toEqual({ changed: true, success: true });
  expect(await tables.Users.first({ id: target })).toMatchObject({
    badges: [],
  });
});

test("surfaces conflicts when a second account tries to claim the author badge", async () => {
  const admin = caller();
  await admin.setBadge({ badge: "author", grant: true, userId: target });
  await expect(
    admin.setBadge({ badge: "author", grant: true, userId: peer })
  ).rejects.toMatchObject({
    code: "CONFLICT",
  });
  expect(await tables.Users.first({ id: target })).toMatchObject({
    badge: "author",
  });
  expect(await tables.Users.first({ id: peer })).toMatchObject({
    badge: null,
    badges: null,
  });
});
