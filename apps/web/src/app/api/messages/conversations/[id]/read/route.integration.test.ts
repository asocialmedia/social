import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";
import { AsyncLocalStorage } from "node:async_hooks";

import { hybridSessionStore } from "@asm/auth/core";
import {
  and,
  closePrisma,
  consumeRateLimitSliding,
  fromPrismaDateTime,
  prisma,
  rawExecute,
  redis,
  toPrismaDateTime,
  unreadMessageCache,
} from "@asm/db";

import { DEN_READ_RECEIPT_RATE_LIMIT } from "@/lib/messages/den-rate-limit";
import { disposableUsers } from "@/lib/test-support/disposable-users";

import allowRead from "./test-sql/allow-read.sql" with { type: "text" };
import rejectRead from "./test-sql/reject-read.sql" with { type: "text" };

const users = disposableUsers("Read receipt tests");
const tables = prisma.orm.public;
const rule = DEN_READ_RECEIPT_RATE_LIMIT;
let reader: string;
let sender: string;
let viewer: string | null;
let conversationId: string;
const at = (day: number) => toPrismaDateTime(new Date(Date.UTC(2026, 0, day)));

const deviceToken = new AsyncLocalStorage<string>();
mock.module("@/lib/auth/session", () => ({
  getSessionCheckFromApi: async () => {
    const token = deviceToken.getStore();
    const session = token ? await hybridSessionStore.findByToken(token) : null;
    const id = token ? session?.userId : viewer;
    return { result: id ? { user: { id } } : null };
  },
}));
const { POST } = await import("./route");

const member = () =>
  tables.MessageConversationMembers.where((row) =>
    and(row.conversationId.eq(conversationId), row.userId.eq(reader))
  );
const bucket = (id: string) => `ratelimit:${rule.bucket}:${id}:sliding`;

beforeEach(async () => {
  [reader, sender] = await Promise.all([users.create(), users.create()]);
  viewer = reader;
  ({ id: conversationId } = await tables.MessageConversations.create({
    changeSeq: 20,
  }));
  await tables.MessageConversationMembers.createAll(
    [reader, sender].map((userId) => ({
      conversationId,
      createdAt: at(1),
      lastReadAt: at(1),
      userId,
    }))
  );
});

afterEach(async () => {
  await redis.del(bucket(reader), bucket(sender));
  await unreadMessageCache.resetMany([reader, sender]);
  await tables.MessageConversations.where({
    id: conversationId,
  }).deleteAndCount();
  await users.clean();
});
afterAll(async () => {
  redis.disconnect();
  await closePrisma();
});

function ack() {
  return POST(
    new Request("http://localhost/api/messages/read", { method: "POST" }),
    {
      params: Promise.resolve({ id: conversationId }),
    }
  );
}

function postMessages(
  entries: { day: number; senderId?: string; deleted?: boolean }[]
) {
  return tables.Messages.createAll(
    entries.map(({ day, senderId = sender, deleted }, index) => ({
      ciphertext: "read fixture",
      conversationId,
      createdAt: at(day),
      creationSequence: index + 1,
      deletedAt: deleted ? at(day) : null,
      iv: "fixture",
      ratchetIndex: index + 1,
      senderId,
    }))
  );
}

test("requires an authenticated member", async () => {
  viewer = null;
  const response = await ack();
  expect(response.status).toBe(401);
  expect(await member().first()).toMatchObject({ lastReadSequence: null });
});

test("advances the durable cursor and decrements only unread visible messages", async () => {
  const [, hidden] = await postMessages([
    { day: 2 },
    { day: 3 },
    { day: 4, deleted: true },
    { day: 5, senderId: reader },
  ]);
  await tables.MessageHiddens.create({ messageId: hidden.id, userId: reader });
  await unreadMessageCache.increment(reader, 10);
  const response = await ack();
  expect(response.status).toBe(200);
  const updated = await member().first();
  expect(updated).toMatchObject({ lastReadSequence: 20, unreadCount: 0 });
  if (!updated?.lastReadAt) {
    throw new Error("Read time was not stored");
  }
  expect(fromPrismaDateTime(updated.lastReadAt).getTime()).toBeGreaterThan(
    Date.UTC(2026, 0, 5)
  );
  expect(await unreadMessageCache.get(reader)).toBe(9);
  const repeated = await ack();
  expect(repeated.status).toBe(200);
  expect(await unreadMessageCache.get(reader)).toBe(9);
});

test("excludes the gap between den membership stints", async () => {
  await tables.MessageConversations.where({ id: conversationId }).updateFirst({
    _type: "DEN",
    ownerId: sender,
  });
  await tables.MessageConversationMembershipEvents.createAll([
    { action: "CREATED", actorId: reader, conversationId, createdAt: at(1) },
    { action: "LEFT", actorId: reader, conversationId, createdAt: at(3) },
    { action: "JOINED", actorId: reader, conversationId, createdAt: at(5) },
  ]);
  await postMessages([{ day: 2 }, { day: 4 }, { day: 6 }]);
  await unreadMessageCache.increment(reader, 10);
  const response = await ack();
  expect(response.status).toBe(200);
  expect(await unreadMessageCache.get(reader)).toBe(8);
});

test("advances the muted conversation without decrementing the global badge", async () => {
  await member().updateFirst({ mutedAt: at(1) });
  await postMessages([{ day: 2 }]);
  await unreadMessageCache.increment(reader, 10);
  const response = await ack();
  expect(response.status).toBe(200);
  expect(await member().first()).toMatchObject({
    lastReadSequence: 20,
    unreadCount: 0,
  });
  expect(await unreadMessageCache.get(reader)).toBe(10);
});

test("returns a retryable error when PostgreSQL rejects the cursor update", async () => {
  await tables.MessageConversations.where({ id: conversationId }).updateFirst({
    changeSeq: 14_731,
  });
  await postMessages([{ day: 2 }]);
  await unreadMessageCache.increment(reader, 10);
  await rawExecute(rejectRead);
  try {
    const response = await ack();
    expect(response.status).toBe(503);
    expect(await member().first()).toMatchObject({ lastReadSequence: null });
    expect(await unreadMessageCache.get(reader)).toBe(10);
  } finally {
    await rawExecute(allowRead);
  }
});

test("persists the read even when Redis rejects badge and publication commands", async () => {
  await postMessages([{ day: 2 }]);
  await unreadMessageCache.increment(reader, 10);
  await redis.acl("SETUSER", "default", "-eval", "-publish");
  try {
    const response = await ack();
    expect(response.status).toBe(200);
    expect(await member().first()).toMatchObject({ lastReadSequence: 20 });
    expect(await unreadMessageCache.get(reader)).toBe(10);
  } finally {
    await redis.acl("SETUSER", "default", "+eval", "+publish");
  }
});

test("meters each reader independently before updating the read cursor", async () => {
  const attempts = await Promise.all(
    Array.from({ length: rule.limit }, () =>
      consumeRateLimitSliding({ ...rule, identifier: reader })
    )
  );
  expect(attempts.every(({ allowed }) => allowed)).toBe(true);
  const denied = await ack();
  expect(denied.status).toBe(429);
  expect(Number(denied.headers.get("retry-after"))).toBeGreaterThan(0);
  expect(await member().first()).toMatchObject({ lastReadSequence: null });
  viewer = sender;
  const permitted = await ack();
  expect(permitted.status).toBe(200);
  expect(await redis.zcard(bucket(sender))).toBe(1);
});

test("two independent sessions acknowledge a message once and revoke independently", async () => {
  viewer = null;
  await postMessages([{ day: 2 }]);
  await unreadMessageCache.increment(reader, 3);
  const tokens = [crypto.randomUUID(), crypto.randomUUID()];
  try {
    await Promise.all(
      tokens.map((token) =>
        hybridSessionStore.create({
          token,
          userId: reader,
          expiresAt: new Date(Date.now() + 60_000),
        })
      )
    );
    const results = await Promise.all(
      tokens.map((token) => deviceToken.run(token, ack))
    );
    expect(results.map((response) => response.status)).toEqual([200, 200]);
    expect(await unreadMessageCache.get(reader)).toBe(2);
    await hybridSessionStore.delete(tokens[0]);
    const revoked = await deviceToken.run(tokens[0], ack);
    const valid = await deviceToken.run(tokens[1], ack);
    expect(revoked.status).toBe(401);
    expect(valid.status).toBe(200);
    expect(await unreadMessageCache.get(reader)).toBe(2);
  } finally {
    await Promise.all(tokens.map((token) => hybridSessionStore.delete(token)));
  }
});
