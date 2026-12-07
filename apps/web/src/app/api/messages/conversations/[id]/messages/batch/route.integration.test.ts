import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import { closePrisma, prisma, redis, toPrismaDateTime } from "@asm/db";
import { seedVerifiedMessageEpochFixture } from "@asm/db/src/messages/testing/epoch-readability-fixture";

import { disposableUsers } from "@/lib/test-support/disposable-users";

import { MAX_BATCH_RESPONSE_BYTES } from "./route";

// Service-backed coverage for POST batch hydration.
// Unit keeps pure validation and the mocked 503. This file uses a real
// conversation, real keys/epochs, real messages, and the real Redis budget,
// with unique identities so the shared run cannot exhaust another quota.
if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error(
    "Run batch hydration integration tests with bun run test --integration."
  );
}

const users = disposableUsers("Batch hydration tests");
const tables = prisma.orm.public;
let viewer: string | null;
let owner: string;
let peer: string;
let conversationId: string;
let visibleId: string;
let hiddenId: string;
const rateKeys = new Set<string>();

mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => (viewer ? { user: { id: viewer } } : null),
}));
const { POST } = await import("./route");

function rateKeyFor(userId: string): Promise<string[]> {
  return redis.keys(`ratelimit:message-batch-hydration:${userId}:*`);
}

function hydrationRequest(
  messages: { id: string; revision: number }[],
  id = conversationId
): Request {
  return new Request(
    `http://localhost/api/messages/conversations/${id}/messages/batch`,
    {
      body: JSON.stringify({ messages }),
      headers: { "Content-Type": "application/json" },
      method: "POST",
    }
  );
}

const context = (id = conversationId) => ({
  params: Promise.resolve({ id }),
});

beforeEach(async () => {
  [owner, peer] = await Promise.all([users.create(), users.create()]);
  viewer = owner;
  visibleId = crypto.randomUUID();
  hiddenId = crypto.randomUUID();
  ({ id: conversationId } = await tables.MessageConversations.create({
    pairKey: [owner, peer].toSorted().join(":"),
  }));
  await tables.MessageConversationMembers.createAll([
    { conversationId, userId: owner },
    { conversationId, userId: peer },
  ]);
  await tables.MessageConversationKeys.create({
    conversationId,
    encryptedKey: "owner-readable-wrap",
    iv: "wrap-iv",
    ownerUserId: owner,
    version: 1,
  });
  const at = toPrismaDateTime(new Date("2026-10-08T00:00:00.000Z"));
  await tables.Messages.createAll([
    {
      ciphertext: "sealed-visible",
      conversationId,
      createdAt: at,
      id: visibleId,
      iv: "iv",
      keyEpoch: 1,
      ratchetIndex: 1,
      revision: 1,
      senderId: peer,
    },
    {
      ciphertext: "sealed-hidden",
      conversationId,
      createdAt: at,
      id: hiddenId,
      iv: "iv",
      keyEpoch: 1,
      ratchetIndex: 2,
      revision: 1,
      senderId: peer,
    },
  ]);
  await tables.MessageHiddens.create({ messageId: hiddenId, userId: owner });
  await seedVerifiedMessageEpochFixture(conversationId);
});

afterEach(async () => {
  if (viewer) {
    for (const key of await rateKeyFor(viewer)) {
      rateKeys.add(key);
    }
  }
  if (owner) {
    for (const key of await rateKeyFor(owner)) {
      rateKeys.add(key);
    }
  }
  if (rateKeys.size > 0) {
    await redis.del(...rateKeys);
  }
  rateKeys.clear();
  await tables.MessageConversations.where({
    id: conversationId,
  }).deleteAndCount();
  await users.clean();
});

afterAll(async () => {
  redis.disconnect();
  await closePrisma();
});

test("requires an authenticated conversation member", async () => {
  viewer = null;
  const unauthorized = await POST(
    hydrationRequest([{ id: visibleId, revision: 1 }]),
    context()
  );
  expect(unauthorized.status).toBe(401);
  viewer = await users.create();
  const notFound = await POST(
    hydrationRequest([{ id: visibleId, revision: 1 }]),
    context()
  );
  expect(notFound.status).toBe(404);
});

test("validates a bounded set of unique revision-scoped ids", async () => {
  const empty = await POST(hydrationRequest([]), context());
  expect(empty.status).toBe(400);
  const oversized = await POST(
    hydrationRequest(
      Array.from({ length: 21 }, () => ({
        id: crypto.randomUUID(),
        revision: 1,
      }))
    ),
    context()
  );
  expect(oversized.status).toBe(400);
  const duplicate = await POST(
    hydrationRequest([
      { id: visibleId, revision: 1 },
      { id: visibleId, revision: 2 },
    ]),
    context()
  );
  expect(duplicate.status).toBe(400);
  const invalidRevision = await POST(
    hydrationRequest([{ id: visibleId, revision: 0 }]),
    context()
  );
  expect(invalidRevision.status).toBe(400);
});

test("returns only currently readable rows and records unavailable hits", async () => {
  const unknownId = crypto.randomUUID();
  const response = await POST(
    hydrationRequest([
      { id: visibleId, revision: 1 },
      { id: hiddenId, revision: 1 },
      { id: unknownId, revision: 1 },
    ]),
    context()
  );
  expect(response.status).toBe(200);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  const body = (await response.json()) as {
    deferredIds: string[];
    messages: { id: string }[];
    unavailableIds: string[];
  };
  expect(body.messages.map((message) => message.id)).toEqual([visibleId]);
  expect(body.deferredIds).toEqual([]);
  expect(body.unavailableIds.toSorted()).toEqual(
    [hiddenId, unknownId].toSorted()
  );
});

test("caps response bytes and returns continuation ids for the next batch", async () => {
  const bigA = crypto.randomUUID();
  const bigB = crypto.randomUUID();
  const at = toPrismaDateTime(new Date("2026-10-08T00:00:01.000Z"));
  await tables.Messages.createAll([
    {
      ciphertext: "a".repeat(700_000),
      conversationId,
      createdAt: at,
      id: bigA,
      iv: "iv",
      keyEpoch: 1,
      ratchetIndex: 10,
      revision: 1,
      senderId: peer,
    },
    {
      ciphertext: "b".repeat(500_000),
      conversationId,
      createdAt: at,
      id: bigB,
      iv: "iv",
      keyEpoch: 1,
      ratchetIndex: 11,
      revision: 1,
      senderId: peer,
    },
  ]);
  const response = await POST(
    hydrationRequest([
      { id: bigA, revision: 1 },
      { id: bigB, revision: 1 },
    ]),
    context()
  );
  expect(response.status).toBe(200);
  const raw = await response.text();
  const body = JSON.parse(raw) as {
    deferredIds: string[];
    messages: { id: string }[];
    unavailableIds: string[];
  };
  expect(new TextEncoder().encode(raw).byteLength).toBeLessThanOrEqual(
    MAX_BATCH_RESPONSE_BYTES
  );
  expect(body.messages.map((message) => message.id)).toEqual([bigA]);
  expect(body.deferredIds).toEqual([bigB]);
  expect(body.unavailableIds).toEqual([]);
});
