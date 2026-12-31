import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import {
  and,
  closePrisma,
  fromPrismaDateTime,
  prisma,
  redis,
  toPrismaDateTime,
  unreadMessageCache,
} from "@asm/db";

import {
  DEN_DETAILS_RATE_LIMIT,
  DEN_PREFS_RATE_LIMIT,
} from "@/lib/messages/den-rate-limit";
import { disposableUsers } from "@/lib/test-support/disposable-users";

const users = disposableUsers("Conversation preferences tests");
const tables = prisma.orm.public;
const originalMute = "2026-01-01T00:00:00.000Z";
let viewer: string | null;
let member: string;
let peer: string;
let conversationId: string;

mock.module("@/lib/auth/session", () => ({
  getSessionCheckFromApi: () => ({
    result: viewer ? { user: { id: viewer } } : null,
  }),
}));
const { PATCH } = await import("./route");

const membership = (userId = member) =>
  tables.MessageConversationMembers.where((row) =>
    and(row.conversationId.eq(conversationId), row.userId.eq(userId))
  );
const budget = (userId = member) =>
  `ratelimit:${DEN_PREFS_RATE_LIMIT.bucket}:${userId}:sliding`;

beforeEach(async () => {
  [member, peer] = await Promise.all([users.create(), users.create()]);
  viewer = member;
  ({ id: conversationId } = await tables.MessageConversations.create({}));
  await tables.MessageConversationMembers.createAll([
    { conversationId, themeKey: "ocean", unreadCount: 4, userId: member },
    { conversationId, unreadCount: 6, userId: peer },
  ]);
});

afterEach(async () => {
  await Promise.all([
    tables.MessageConversations.where((row) =>
      row.id.eq(conversationId)
    ).deleteAndCount(),
    redis.del(budget(), budget(peer), ...(viewer ? [budget(viewer)] : [])),
    unreadMessageCache.resetMany([member, peer]),
  ]);
  await users.clean();
});

afterAll(async () => {
  redis.disconnect();
  await closePrisma();
});

function patch(body: unknown) {
  return PATCH(
    new Request("http://localhost/api/messages/conversations/prefs", {
      body: JSON.stringify(body),
      headers: { "Content-Type": "application/json" },
      method: "PATCH",
    }),
    { params: Promise.resolve({ id: conversationId }) }
  );
}

test("requires authentication and membership", async () => {
  viewer = null;
  const unauthenticated = await patch({ muted: true });
  expect(unauthenticated.status).toBe(401);
  viewer = await users.create();
  const forbidden = await patch({ muted: true });
  expect(forbidden.status).toBe(404);
  expect(await membership().first()).toMatchObject({ mutedAt: null });
});

test("persists a mute timestamp, clears unread state and preserves other preferences", async () => {
  await unreadMessageCache.increment(member, 4);
  await unreadMessageCache.increment(peer, 6);
  const response = await patch({ muted: true });
  expect(response.status).toBe(200);
  const persisted = await membership().first();
  expect(persisted).toMatchObject({ themeKey: "ocean", unreadCount: null });
  if (!persisted?.mutedAt) {
    throw new Error("The member has no persisted mute timestamp.");
  }
  expect(await response.json()).toMatchObject({
    prefs: {
      mutedAt: fromPrismaDateTime(persisted.mutedAt).toISOString(),
      themeKey: "ocean",
      wallpaperDim: null,
      wallpaperKey: null,
      wallpaperMediaId: null,
    },
  });
  expect(await unreadMessageCache.get(member)).toBeNull();
  expect(await unreadMessageCache.get(peer)).toBe(6);
  expect(await membership(peer).first()).toMatchObject({
    mutedAt: null,
    unreadCount: 6,
  });

  await unreadMessageCache.increment(member, 1);
  const unmuted = await patch({ muted: false });
  expect(unmuted.status).toBe(200);
  expect(await membership().first()).toMatchObject({ mutedAt: null });
  expect(await unreadMessageCache.get(member)).toBeNull();
});

test("theme-only writes preserve mute and the Redis badge", async () => {
  await membership().updateFirst({
    mutedAt: toPrismaDateTime(new Date(originalMute)),
    themeKey: null,
  });
  await unreadMessageCache.increment(member, 4);
  const updated = await patch({ themeKey: "ocean" });
  expect(updated.status).toBe(200);
  expect(await membership().first()).toMatchObject({
    mutedAt: toPrismaDateTime(new Date(originalMute)),
    themeKey: "ocean",
    unreadCount: 4,
  });
  expect(await unreadMessageCache.get(member)).toBe(4);
});

test("re-muting preserves the original timestamp", async () => {
  await membership().updateFirst({
    mutedAt: toPrismaDateTime(new Date(originalMute)),
  });
  const response = await patch({ muted: true });
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    prefs: { mutedAt: originalMute },
  });
});

test.each([{ themeKey: "not-a-real-theme" }, {}, { muted: "yes" }])(
  "rejects invalid preferences %j without changing the row",
  async (body) => {
    const before = await membership().first();
    const invalid = await patch(body);
    expect(invalid.status).toBe(400);
    expect(await membership().first()).toEqual(before);
  }
);

test("charges the prefs bucket per account and returns retry-after when full", async () => {
  const before = await membership().first();
  const charged = await patch({ themeKey: "ocean" });
  expect(charged.status).toBe(200);
  expect(await redis.zcard(budget())).toBe(1);
  expect(await redis.zcard(budget(peer))).toBe(0);
  const commands = redis.pipeline();
  const now = Date.now();
  for (let index = 1; index < DEN_PREFS_RATE_LIMIT.limit; index += 1) {
    commands.zadd(budget(), now, `fixture-${index}`);
  }
  await commands.exec();
  await unreadMessageCache.increment(member, 4);
  const response = await patch({ muted: true });
  expect(response.status).toBe(429);
  expect(Number(response.headers.get("retry-after"))).toBeGreaterThan(0);
  expect(await membership().first()).toMatchObject({
    mutedAt: before?.mutedAt,
    unreadCount: before?.unreadCount,
  });
  expect(await unreadMessageCache.get(member)).toBe(4);

  viewer = peer;
  const peerResponse = await patch({ muted: true });
  expect(peerResponse.status).toBe(200);
});

test("the prefs budget is at least as large as the den details budget", () => {
  expect(DEN_PREFS_RATE_LIMIT.limit).toBeGreaterThanOrEqual(
    DEN_DETAILS_RATE_LIMIT.limit
  );
});

test("ordinary den members cannot change shared wallpaper or dim", async () => {
  await tables.MessageConversations.where((row) =>
    row.id.eq(conversationId)
  ).updateFirst({ _type: "DEN", ownerId: peer });
  const response = await patch({ wallpaperDim: 50 });
  expect(response.status).toBe(403);
  expect(
    await tables.MessageConversations.first({ id: conversationId })
  ).toMatchObject({
    wallpaperDim: null,
    wallpaperKey: null,
  });
  expect(await membership().first()).toMatchObject({ wallpaperDim: null });
});
