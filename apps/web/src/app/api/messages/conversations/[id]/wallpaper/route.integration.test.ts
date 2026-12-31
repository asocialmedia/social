import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import {
  MEDIA_SCAN_QUEUE,
  closePrisma,
  closeQueueConnections,
  getQueue,
  prisma,
  redis,
  scheduleMediaCleanup,
} from "@asm/db";

import {
  DEN_PREFS_RATE_LIMIT,
  DEN_WALLPAPER_RATE_LIMIT,
} from "@/lib/messages/den-rate-limit";
import { disposableUsers } from "@/lib/test-support/disposable-users";

const users = disposableUsers("Conversation wallpaper tests");
const tables = prisma.orm.public;
const rule = DEN_WALLPAPER_RATE_LIMIT;
let owner: string;
let peer: string;
let viewer: string;
let conversation: string;
let current: string;
let next: string;
const jobs = new Set<string>();
const budget = (userId: string) => `ratelimit:${rule.bucket}:${userId}:sliding`;

mock.module("@/lib/auth/session", () => ({
  getSessionCheckFromApi: () => ({ result: { user: { id: viewer } } }),
}));
const { DELETE, POST } = await import("./route");

function asset(userId: string) {
  const id = crypto.randomUUID();
  jobs.add(id);
  return {
    _type: "IMAGE" as const,
    detectedMime: "image/png",
    height: 1080,
    id,
    mimeType: "image/png",
    size: 400_000,
    status: "READY" as const,
    url: `/api/media/${id}`,
    userId,
    width: 1920,
  };
}
beforeEach(async () => {
  [owner, peer] = await Promise.all([users.create(), users.create()]);
  viewer = owner;
  ({ id: conversation } = await tables.MessageConversations.create({}));
  const [oldMedia, replacement] = await tables.PostMedia.createAll([
    asset(owner),
    asset(owner),
  ]);
  current = oldMedia.id;
  next = replacement.id;
  await tables.MessageConversationMembers.createAll([
    { conversationId: conversation, userId: owner, wallpaperMediaId: current },
    { conversationId: conversation, userId: peer },
  ]);
});
afterEach(async () => {
  const queue = getQueue(MEDIA_SCAN_QUEUE);
  await Promise.all([...jobs].map((id) => queue.remove(`media-cleanup-${id}`)));
  jobs.clear();
  await redis.del(budget(owner), budget(peer));
  await tables.MessageConversations.where({
    id: conversation,
  }).deleteAndCount();
  await users.clean();
});
afterAll(async () => {
  await closeQueueConnections();
  redis.disconnect();
  await closePrisma();
});

const getCleanup = (id: string) =>
  getQueue(MEDIA_SCAN_QUEUE).getJob(`media-cleanup-${id}`);
const membership = () =>
  tables.MessageConversationMembers.where({
    conversationId: conversation,
    userId: owner,
  }).first();

function link(mediaId: string, id = conversation) {
  return POST(
    new Request("http://localhost/api/messages/wallpaper", {
      body: JSON.stringify({ mediaId }),
      method: "POST",
    }),
    { params: Promise.resolve({ id }) }
  );
}
function clear(id = conversation) {
  return DELETE(
    new Request("http://localhost/api/messages/wallpaper", {
      method: "DELETE",
    }),
    { params: Promise.resolve({ id }) }
  );
}

test("links the ready image, cancels its old job and queues the replaced and removed images", async () => {
  await scheduleMediaCleanup(next);
  expect(await getCleanup(next)).toBeDefined();
  const linked = await link(next);
  expect(linked.status).toBe(200);
  expect(await linked.json()).toMatchObject({
    prefs: { wallpaperKey: null, wallpaperMediaId: next },
  });
  expect(await membership()).toMatchObject({ wallpaperMediaId: next });
  expect(await getCleanup(next)).toBeUndefined();
  const replaced = await getCleanup(current);
  expect(replaced?.data).toEqual({ mediaId: current });
  expect(await replaced?.getState()).toBe("delayed");
  expect(await redis.zcard(budget(owner))).toBe(1);

  const removed = await clear();
  expect(removed.status).toBe(200);
  expect(await membership()).toMatchObject({ wallpaperMediaId: null });
  const cleanup = await getCleanup(next);
  expect(cleanup?.data).toEqual({ mediaId: next });
  expect(await cleanup?.getState()).toBe("delayed");
  expect(await redis.zcard(budget(owner))).toBe(2);
  expect(rule.limit).toBeLessThan(DEN_PREFS_RATE_LIMIT.limit);
});

test("rejects another user's media without changing the member's wallpaper", async () => {
  const foreign = await tables.PostMedia.create(asset(peer));
  const response = await link(foreign.id);
  expect(response.status).toBe(404);
  expect(await membership()).toMatchObject({ wallpaperMediaId: current });
  expect(await getCleanup(current)).toBeUndefined();
});

test("a depleted account is rejected before lookup or queue work and another account can still proceed", async () => {
  const now = Date.now();
  await redis.zadd(
    budget(owner),
    ...Array.from({ length: rule.limit }, (_, index) => [
      now,
      `seed-${index}`,
    ]).flat()
  );
  const results = await Promise.all([link(next, crypto.randomUUID()), clear()]);
  expect(results.map(({ status }) => status)).toEqual([429, 429]);
  expect(Number(results[0].headers.get("retry-after"))).toBeGreaterThan(0);
  expect(await membership()).toMatchObject({ wallpaperMediaId: current });
  expect(await getCleanup(current)).toBeUndefined();
  viewer = peer;
  const allowed = await clear();
  expect(allowed.status).toBe(200);
  expect(await redis.zcard(budget(peer))).toBe(1);
});

test("ordinary Den members cannot link or clear the shared wallpaper", async () => {
  await tables.MessageConversations.where({ id: conversation }).updateFirst({
    _type: "DEN",
    name: "Wallpaper Den",
    ownerId: peer,
  });
  await tables.MessageConversationMembers.where({
    conversationId: conversation,
    userId: peer,
  }).updateFirst({ role: "OWNER" });
  const responses = await Promise.all([link(next), clear()]);
  expect(responses.map(({ status }) => status)).toEqual([403, 403]);
  expect(await membership()).toMatchObject({ wallpaperMediaId: current });
  expect(await getCleanup(current)).toBeUndefined();
});
