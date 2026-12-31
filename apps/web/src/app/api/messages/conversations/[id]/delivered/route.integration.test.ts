import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import {
  and,
  closePrisma,
  consumeRateLimitSliding,
  createSubscriberConnection,
  fromPrismaDateTime,
  messageChannel,
  prisma,
  redis,
  toPrismaDateTime,
} from "@asm/db";

import {
  DEN_DELIVERY_RECEIPT_RATE_LIMIT,
  DEN_READ_RECEIPT_RATE_LIMIT,
} from "@/lib/messages/den-rate-limit";
import { disposableUsers } from "@/lib/test-support/disposable-users";

const users = disposableUsers("Delivery receipt tests");
const tables = prisma.orm.public;
let viewer: string | null;
let recipient: string;
let sender: string;
let conversation: string;
let older: string;
let newer: string;
let own: string;
const later = new Date("2026-01-01T00:00:01.000Z");
const earlier = new Date("2026-01-01T00:00:00.000Z");

mock.module("@/lib/auth/session", () => ({
  getSessionCheckFromApi: () => ({
    result: viewer ? { user: { id: viewer } } : null,
  }),
}));
const { POST } = await import("./route");

const limiter = DEN_DELIVERY_RECEIPT_RATE_LIMIT;
const key = (bucket: string, user: string) =>
  `ratelimit:${bucket}:${user}:sliding`;

beforeEach(async () => {
  [recipient, sender] = await Promise.all([users.create(), users.create()]);
  viewer = recipient;
  ({ id: conversation } = await tables.MessageConversations.create({}));
  await tables.MessageConversationMembers.createAll(
    [recipient, sender].map((userId) => ({
      conversationId: conversation,
      userId,
    }))
  );
  const messages = await tables.Messages.createAll(
    [
      { date: earlier, senderId: sender },
      { date: later, senderId: sender },
      { date: later, senderId: recipient },
    ].map(({ date, senderId }, index) => ({
      ciphertext: "delivery fixture",
      conversationId: conversation,
      createdAt: toPrismaDateTime(date),
      iv: "fixture",
      ratchetIndex: index + 1,
      senderId,
    }))
  );
  [older, newer, own] = messages.map(({ id }) => id);
});

afterEach(async () => {
  await redis.del(
    key(limiter.bucket, recipient),
    key(limiter.bucket, sender),
    ...(viewer ? [key(limiter.bucket, viewer)] : [])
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

function ack(messageId: unknown = newer) {
  return POST(
    new Request("http://localhost/api/messages/delivered", {
      body: JSON.stringify({ messageId }),
      method: "POST",
    }),
    { params: Promise.resolve({ id: conversation }) }
  );
}

async function watermark(userId = recipient) {
  const member = await tables.MessageConversationMembers.where((row) =>
    and(row.conversationId.eq(conversation), row.userId.eq(userId))
  ).first();
  return member?.lastDeliveredAt
    ? fromPrismaDateTime(member.lastDeliveredAt)
    : null;
}

test("requires a session and membership", async () => {
  viewer = null;
  const guest = await ack();
  expect(guest.status).toBe(401);
  viewer = await users.create();
  const outsider = await ack();
  expect(outsider.status).toBe(404);
  expect(await watermark()).toBeNull();
});

test("rejects invalid and unknown message IDs without advancing the watermark", async () => {
  const invalid = await ack(null);
  const missing = await ack(crypto.randomUUID());
  expect([invalid.status, missing.status]).toEqual([400, 404]);
  expect(await watermark()).toBeNull();
});

test("ignores the caller's own message and publishes one event for a monotonic advance", async () => {
  const subscriber = createSubscriberConnection();
  const channel = messageChannel(conversation);
  const marker = crypto.randomUUID();
  const received = Promise.withResolvers<boolean>();
  const events: unknown[] = [];
  subscriber.on("message", (_channel, message) => {
    if (message === marker) {
      received.resolve(true);
    } else {
      events.push(JSON.parse(message));
    }
  });
  try {
    await subscriber.subscribe(channel);
    const self = await ack(own);
    expect(self.status).toBe(200);
    expect(await watermark()).toBeNull();
    const latest = await ack(newer);
    const duplicate = await ack(newer);
    const stale = await ack(older);
    expect([latest.status, duplicate.status, stale.status]).toEqual([
      200, 200, 200,
    ]);
    expect(await watermark()).toEqual(later);
    expect(await watermark(sender)).toBeNull();
    await redis.publish(channel, marker);
    const timeout = setTimeout(
      () => received.reject(new Error("No Redis marker received")),
      2000
    );
    try {
      await received.promise;
    } finally {
      clearTimeout(timeout);
    }
    expect(events).toEqual([
      expect.objectContaining({
        conversationId: conversation,
        deliveredAt: later.toISOString(),
        kind: "conversation.delivered",
        userId: recipient,
      }),
    ]);
  } finally {
    subscriber.disconnect();
  }
});

test("keeps the watermark durable when Redis denies publishing", async () => {
  await redis.acl("SETUSER", "default", "-publish");
  try {
    const result = await ack();
    expect(result.status).toBe(200);
    expect(await watermark()).toEqual(later);
  } finally {
    await redis.acl("SETUSER", "default", "+publish");
  }
});

test("charges only the caller's delivery bucket and rejects before looking up a missing message", async () => {
  const permitted = await ack(own);
  expect(permitted.status).toBe(200);
  expect(await redis.zcard(key(limiter.bucket, recipient))).toBe(1);
  expect(await redis.zcard(key(limiter.bucket, sender))).toBe(0);
  expect(
    await redis.zcard(key(DEN_READ_RECEIPT_RATE_LIMIT.bucket, recipient))
  ).toBe(0);
  const options = { ...limiter, identifier: recipient };
  const remaining = await Promise.all(
    Array.from({ length: limiter.limit - 1 }, () =>
      consumeRateLimitSliding(options)
    )
  );
  expect(remaining.every(({ allowed }) => allowed)).toBe(true);
  const denied = await ack(crypto.randomUUID());
  expect(denied.status).toBe(429);
  expect(Number(denied.headers.get("retry-after"))).toBeGreaterThan(0);
  expect(await watermark()).toBeNull();
});
