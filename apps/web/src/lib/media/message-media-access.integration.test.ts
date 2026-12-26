import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  test,
} from "bun:test";

import { closePrisma, prisma, redis } from "@asm/db";

import { isMessageMediaViewer } from "./message-media-access";

let conversationId: string;
let viewerId: string;
let peerId: string;

function cacheKey(userId: string) {
  return `msgmedia:member:${conversationId}:${userId}`;
}

beforeEach(async () => {
  conversationId = crypto.randomUUID();
  viewerId = crypto.randomUUID();
  peerId = crypto.randomUUID();
  await prisma.transaction(async (tx) => {
    await tx.orm.public.Users.createAll(
      [viewerId, peerId].map((id) => ({ displayName: id, id, username: id }))
    );
    await tx.orm.public.MessageConversations.create({ id: conversationId });
    await tx.orm.public.MessageConversationMembers.createAll(
      [viewerId, peerId].map((userId) => ({ conversationId, userId }))
    );
  });
});

afterEach(async () => {
  await prisma.orm.public.MessageConversations.where({
    id: conversationId,
  }).deleteAndCount();
  await prisma.orm.public.Users.where((user) =>
    user.id.in([viewerId, peerId])
  ).deleteAndCount();
  await redis.del(cacheKey(viewerId), cacheKey(peerId));
});

afterAll(async () => {
  redis.disconnect();
  await closePrisma();
});

describe("message media access", () => {
  test("admits conversation members and denies strangers", async () => {
    const stranger = crypto.randomUUID();
    expect(await isMessageMediaViewer(conversationId, viewerId)).toBe(true);
    expect(await isMessageMediaViewer(conversationId, stranger)).toBe(false);
  });

  test("either direction of a block denies direct-message media access", async () => {
    await prisma.orm.public.Blocks.create({
      blockedId: viewerId,
      blockerId: peerId,
    });
    expect(await isMessageMediaViewer(conversationId, viewerId)).toBe(false);
    expect(await isMessageMediaViewer(conversationId, peerId)).toBe(false);
  });

  test("a pairwise block does not deny a den member access", async () => {
    await prisma.orm.public.MessageConversations.where({
      id: conversationId,
    }).updateFirst({ _type: "DEN" });
    await prisma.orm.public.Blocks.create({
      blockedId: viewerId,
      blockerId: peerId,
    });
    expect(await isMessageMediaViewer(conversationId, viewerId)).toBe(true);
  });

  test("uses the cached decision until invalidated and then rereads membership", async () => {
    expect(await isMessageMediaViewer(conversationId, viewerId)).toBe(true);
    expect(await redis.get(cacheKey(viewerId))).toBe("1");
    expect(await redis.ttl(cacheKey(viewerId))).toBeGreaterThan(0);

    await prisma.orm.public.MessageConversationMembers.where({
      conversationId,
      userId: viewerId,
    }).deleteAndCount();
    expect(await isMessageMediaViewer(conversationId, viewerId)).toBe(true);

    await redis.del(cacheKey(viewerId));
    expect(await isMessageMediaViewer(conversationId, viewerId)).toBe(false);
    expect(await redis.get(cacheKey(viewerId))).toBe("0");
  });
});
