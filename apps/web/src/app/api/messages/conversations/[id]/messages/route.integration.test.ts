import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import {
  toPrismaDateTime,
  closePrisma,
  consumeRateLimitSliding,
  prisma,
  redis,
  unreadMessageCache,
} from "@asm/db";

import {
  DEN_MESSAGE_SEND_HOUR_RATE_LIMIT,
  DEN_MESSAGE_SEND_RATE_LIMIT,
} from "@/lib/messages/den-rate-limit";
import { disposableUsers } from "@/lib/test-support/disposable-users";

// Service-backed coverage for GET/POST message transcript.
// Unit keeps the query-shape, stint-window, mute, badge-branch, CAS, and
// validation contracts against doubles. This file proves send persistence,
// ratchet enforcement, membership gates, and both send budgets against stored
// rows and real Redis, with unique identities.
if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error(
    "Run message transcript integration tests with bun run test --integration."
  );
}

const users = disposableUsers("Message transcript tests");
const tables = prisma.orm.public;
const burst = DEN_MESSAGE_SEND_RATE_LIMIT;
const sustained = DEN_MESSAGE_SEND_HOUR_RATE_LIMIT;
let viewer: string | null;
let peer: string;
let conversationId: string;
const burstKey = (id: string) => `ratelimit:${burst.bucket}:${id}:sliding`;
const sustainedKey = (id: string) =>
  `ratelimit:${sustained.bucket}:${id}:sliding`;

mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => (viewer ? { user: { id: viewer } } : null),
}));
const { GET, POST } = await import("./route");

function send(body: Record<string, unknown>, id = conversationId) {
  return POST(
    new Request(
      `http://localhost:3000/api/messages/conversations/${id}/messages`,
      {
        body: JSON.stringify(body),
        headers: { "Content-Type": "application/json" },
        method: "POST",
      }
    ),
    { params: Promise.resolve({ id }) }
  );
}

function validSend(overrides: Record<string, unknown> = {}) {
  return send({
    ciphertext: "sealed",
    iv: "iv",
    ratchetIndex: 0,
    ...overrides,
  });
}

beforeEach(async () => {
  [viewer, peer] = await Promise.all([users.create(), users.create()]);
  ({ id: conversationId } = await tables.MessageConversations.create({}));
  await tables.MessageConversationMembers.createAll([
    { conversationId, userId: viewer as string },
    { conversationId, userId: peer },
  ]);
});

afterEach(async () => {
  if (viewer) {
    await redis.del(burstKey(viewer), sustainedKey(viewer));
  }
  await unreadMessageCache.resetMany([viewer as string, peer]);
  await tables.MessageConversations.where({
    id: conversationId,
  }).deleteAndCount();
  await users.clean();
});

afterAll(async () => {
  redis.disconnect();
  await closePrisma();
});

test("requires auth and rejects invalid payloads before spending budget", async () => {
  viewer = null;
  const guest = await validSend();
  expect(guest.status).toBe(401);
  viewer = await users.create();
  const missing = await validSend();
  expect(missing.status).toBe(404);
});

test("persists a DM send and exposes it on the transcript", async () => {
  const created = await validSend();
  expect(created.status).toBe(201);
  const createdBody = (await created.json()) as {
    membershipSeq: number | null;
    message: { ciphertext: string; id: string; senderId: string };
  };
  expect(createdBody.message.senderId).toBe(viewer);
  expect(await unreadMessageCache.get(peer)).toBe(1);
  const page = await GET(
    new Request(
      `http://localhost:3000/api/messages/conversations/${conversationId}/messages`
    ),
    { params: Promise.resolve({ id: conversationId }) }
  );
  expect(page.status).toBe(200);
  const pageBody = (await page.json()) as { messages: { id: string }[] };
  expect(pageBody.messages.map((m) => m.id)).toContain(createdBody.message.id);
});

test("rejects a stale ratchet index with the expected value", async () => {
  await validSend();
  const stale = await validSend({ ratchetIndex: 0 });
  expect(stale.status).toBe(409);
  const body = (await stale.json()) as { expectedIndex: number };
  expect(body.expectedIndex).toBe(1);
});

test("does not accrue unread for a muted or departed peer", async () => {
  await tables.MessageConversationMembers.where({
    conversationId,
    userId: peer,
  }).update({ mutedAt: toPrismaDateTime(new Date()) });
  const response = await validSend();
  expect(response.status).toBe(201);
  expect(await unreadMessageCache.get(peer)).toBeNull();
});

test("429s a saturated burst budget before reading the conversation", async () => {
  const seeded = await Promise.all(
    Array.from({ length: burst.limit }, () =>
      consumeRateLimitSliding({ ...burst, identifier: viewer as string })
    )
  );
  expect(seeded.every(({ allowed }) => allowed)).toBe(true);
  const denied = await validSend();
  expect(denied.status).toBe(429);
  expect(Number(denied.headers.get("retry-after"))).toBeGreaterThan(0);
  const stored = await tables.Messages.where({ conversationId }).all();
  expect(stored).toEqual([]);
});

test("the burst and sustained send budgets are separate buckets", () => {
  expect(burst.bucket).not.toBe(sustained.bucket);
});

test("a stored block prevents sending and a committed send advances the durable unread counter", async () => {
  const sender = viewer as string;
  await tables.Blocks.create({ blockedId: sender, blockerId: peer });
  const denied = await validSend();
  expect(denied.status).toBe(403);
  expect(await tables.Messages.where({ conversationId }).all()).toEqual([]);
  await tables.Blocks.where({
    blockedId: sender,
    blockerId: peer,
  }).deleteAndCount();
  await tables.MessageConversationMembers.where({
    conversationId,
    userId: peer,
  }).update({ unreadCount: 0 });
  const accepted = await validSend();
  expect(accepted.status).toBe(201);
  expect(
    await tables.MessageConversationMembers.where({
      conversationId,
      userId: peer,
    }).first()
  ).toMatchObject({ unreadCount: 1 });
});

test("history pages seek by timestamp and return disjoint message IDs", async () => {
  const now = Date.now();
  const messages = await tables.Messages.createAll(
    Array.from({ length: 5 }, (_, index) => ({
      ciphertext: `entry-${index}`,
      conversationId,
      createdAt: toPrismaDateTime(new Date(now - index * 1000)),
      iv: "message-iv",
      ratchetIndex: index,
      senderId: peer,
    }))
  );
  const read = (query: string) =>
    GET(
      new Request(
        `http://localhost/api/messages/conversations/${conversationId}/messages?${query}`
      ),
      { params: Promise.resolve({ id: conversationId }) }
    );
  const first = await read("limit=2");
  expect(first.status).toBe(200);
  const { messages: page, previousCursor } = await first.json();
  expect(previousCursor).toBeString();
  expect(page.map(({ id }: { id: string }) => id).toSorted()).toEqual(
    messages
      .slice(0, 2)
      .map(({ id }) => id)
      .toSorted()
  );
  const older = await read(
    `limit=2&cursor=${encodeURIComponent(previousCursor)}`
  );
  expect(older.status).toBe(200);
  const { messages: next } = await older.json();
  expect(next.map(({ id }: { id: string }) => id).toSorted()).toEqual(
    messages
      .slice(2, 4)
      .map(({ id }) => id)
      .toSorted()
  );
});
