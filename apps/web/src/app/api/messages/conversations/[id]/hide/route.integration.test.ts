import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import {
  closePrisma,
  prisma,
  redis,
  toPrismaDateTime,
  unreadMessageCache,
} from "@asm/db";
import { SQL } from "bun";

import { DEN_MESSAGE_HIDE_RATE_LIMIT } from "@/lib/messages/den-rate-limit";
import { disposableUsers } from "@/lib/test-support/disposable-users";

const users = disposableUsers("Message hide tests");
const tables = prisma.orm.public;
const rule = DEN_MESSAGE_HIDE_RATE_LIMIT;
let viewer: string | null;
let member: string;
let peer: string;
let conversation: string;
let inbound: string;
let own: string;
const unreadKey = () => `unread:messages:${member}`;
const rateKey = (id: string) => `ratelimit:${rule.bucket}:${id}:sliding`;

mock.module("@/lib/auth/session", () => ({
  getSessionCheckFromApi: () => ({
    result: viewer ? { user: { id: viewer } } : null,
  }),
}));
const { POST } = await import("./route");

beforeEach(async () => {
  [member, peer] = await Promise.all([users.create(), users.create()]);
  viewer = member;
  ({ id: conversation } = await tables.MessageConversations.create({}));
  await tables.MessageConversationMembers.createAll([
    {
      conversationId: conversation,
      lastReadAt: toPrismaDateTime(new Date(0)),
      userId: member,
    },
    { conversationId: conversation, userId: peer },
  ]);
  const [received, sent] = await tables.Messages.createAll(
    [peer, member].map((senderId) => ({
      ciphertext: "ciphertext",
      conversationId: conversation,
      id: crypto.randomUUID(),
      iv: "iv",
      ratchetIndex: 0,
      senderId,
    }))
  );
  inbound = received.id;
  own = sent.id;
});

afterEach(async () => {
  await redis.del(
    unreadKey(),
    ...[member, peer, viewer ?? member].map(rateKey)
  );
  await tables.MessageConversations.where({
    id: conversation,
  }).deleteAndCount();
  await users.clean();
});
afterAll(async () => {
  redis.disconnect();
  await closePrisma();
});

function request(body: unknown) {
  return new Request("http://localhost/api/messages/conversations/convo/hide", {
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
    method: "POST",
  });
}

const call = (body: unknown) => POST(request(body), options());
const options = () => ({ params: Promise.resolve({ id: conversation }) });

const hiddenMessages = () =>
  tables.MessageHiddens.where({ userId: member }).select("messageId").all();

test("requires authentication and real conversation membership", async () => {
  viewer = null;
  const guest = await call({ messageIds: [inbound] });
  expect(guest.status).toBe(401);
  viewer = await users.create();
  const outsider = await call({ messageIds: [inbound] });
  expect(outsider.status).toBe(404);
});

test("rejects malformed, empty, and oversized batches without writing hides", async () => {
  const responses = await Promise.all(
    [
      {},
      { messageIds: [] },
      { messageIds: inbound },
      { messageIds: [null, 1, ""] },
      { messageIds: Array.from({ length: 101 }, () => crypto.randomUUID()) },
    ].map(call)
  );
  expect(responses.map(({ status }) => status)).toEqual([
    400, 400, 400, 400, 400,
  ]);
  expect(await hiddenMessages()).toEqual([]);
});

test("deduplicates ids, skips unrelated messages, and credits only unread hides", async () => {
  const foreignConversation = await tables.MessageConversations.create({});
  try {
    const foreign = await tables.Messages.create({
      ciphertext: "foreign message",
      conversationId: foreignConversation.id,
      id: crypto.randomUUID(),
      iv: "iv",
      ratchetIndex: 0,
      senderId: peer,
    });
    await unreadMessageCache.increment(member, 3);
    const response = await call({
      messageIds: [inbound, foreign.id, own, inbound],
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ hidden: 2 });
    const hidden = await hiddenMessages();
    expect(hidden.map(({ messageId }) => messageId).toSorted()).toEqual(
      [inbound, own].toSorted()
    );
    expect(await unreadMessageCache.get(member)).toBe(2);
    const retry = await call({ messageIds: [inbound, own] });
    expect(await retry.json()).toEqual({ hidden: 0 });
    expect(await unreadMessageCache.get(member)).toBe(2);
  } finally {
    await tables.MessageConversations.where({
      id: foreignConversation.id,
    }).deleteAndCount();
  }
});

test("commits hides even when Redis rejects the unread decrement", async () => {
  await redis.hset(unreadKey(), "invalid", "counter");
  const response = await call({ messageIds: [inbound, own] });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ hidden: 2 });
  expect(await hiddenMessages()).toHaveLength(2);
  expect(await redis.hgetall(unreadKey())).toEqual({ invalid: "counter" });
});

test("returns a retryable error when PostgreSQL rejects the hide", async () => {
  await using sql = new SQL(process.env.DATABASE_URL ?? "");
  const constraint = `reject_hide_${inbound.replaceAll("-", "")}`;
  await sql.unsafe(
    `ALTER TABLE message_hidden ADD CONSTRAINT "${constraint}" CHECK ("messageId" <> '${inbound}') NOT VALID`
  );
  try {
    await unreadMessageCache.increment(member, 1);
    const response = await call({ messageIds: [inbound] });
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({
      error: "Messages could not be hidden. Please try again.",
    });
    expect(await hiddenMessages()).toEqual([]);
    expect(await unreadMessageCache.get(member)).toBe(1);
  } finally {
    await sql.unsafe(
      `ALTER TABLE message_hidden DROP CONSTRAINT "${constraint}"`
    );
  }
});

test("rejects a hide if membership ends after the route's initial read", async () => {
  const input = request({ messageIds: [inbound] });
  const originalJson = input.json.bind(input);
  input.json = async () => {
    await tables.MessageConversationMembers.where({
      conversationId: conversation,
      userId: member,
    }).updateFirst({ leftAt: toPrismaDateTime(new Date()) });
    return originalJson();
  };
  const response = await POST(input, options());
  expect(response.status).toBe(403);
  expect(await hiddenMessages()).toEqual([]);
});

test("charges the account's Redis budget and refuses an over-budget request", async () => {
  const accepted = await call({ messageIds: [inbound] });
  expect(accepted.status).toBe(200);
  expect(await redis.zcard(rateKey(member))).toBe(1);
  const now = Date.now();
  await redis.zadd(
    rateKey(member),
    ...Array.from({ length: rule.limit - 1 }, (_, index) => [
      now + index,
      `seed-${index}`,
    ]).flat()
  );
  const denied = await call({ messageIds: [own] });
  expect(denied.status).toBe(429);
  expect(Number(denied.headers.get("retry-after"))).toBeGreaterThan(0);
  expect(await hiddenMessages()).toEqual([{ messageId: inbound }]);
});
