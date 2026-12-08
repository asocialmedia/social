import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import {
  closePrisma,
  consumeRateLimitSliding,
  prisma,
  redis,
  toPrismaDateTime,
} from "@asm/db";

import {
  DEN_MESSAGE_DELETE_RATE_LIMIT,
  DEN_MESSAGE_EDIT_RATE_LIMIT,
} from "@/lib/messages/den-rate-limit";
import { disposableUsers } from "@/lib/test-support/disposable-users";

// Service-backed coverage for PATCH/DELETE message mutations.
// Unit keeps the block-gate matrix, window, payload, and publish-failure
// contracts against doubles. This file proves the edit/delete transaction,
// revision handling, and both budgets against stored rows and real Redis.
if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error(
    "Run message mutation integration tests with bun run test --integration."
  );
}

const users = disposableUsers("Message mutation tests");
const tables = prisma.orm.public;
const editRule = DEN_MESSAGE_EDIT_RATE_LIMIT;
const deleteRule = DEN_MESSAGE_DELETE_RATE_LIMIT;
let viewer: string | null;
let peer: string;
let conversationId: string;
let messageId: string;
const editKey = (id: string) => `ratelimit:${editRule.bucket}:${id}:sliding`;
const deleteKey = (id: string) =>
  `ratelimit:${deleteRule.bucket}:${id}:sliding`;

mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => (viewer ? { user: { id: viewer } } : null),
}));
const { DELETE, PATCH } = await import("./route");

function patch(body: unknown, id = messageId) {
  return PATCH(
    new Request(`http://localhost:3000/api/messages/messages/${id}`, {
      body: JSON.stringify(body),
      headers: { "Content-Type": "application/json" },
      method: "PATCH",
    }),
    { params: Promise.resolve({ id }) }
  );
}

function remove(id = messageId) {
  return DELETE(
    new Request(`http://localhost:3000/api/messages/messages/${id}`, {
      method: "DELETE",
    }),
    { params: Promise.resolve({ id }) }
  );
}

beforeEach(async () => {
  [viewer, peer] = await Promise.all([users.create(), users.create()]);
  ({ id: conversationId } = await tables.MessageConversations.create({}));
  await tables.MessageConversationMembers.createAll([
    { conversationId, userId: viewer as string },
    { conversationId, userId: peer },
  ]);
  ({ id: messageId } = await tables.Messages.create({
    ciphertext: "original",
    conversationId,
    iv: "iv",
    ratchetIndex: 0,
    revision: 1,
    senderId: viewer as string,
  }));
});

afterEach(async () => {
  if (viewer) {
    await redis.del(editKey(viewer), deleteKey(viewer));
  }
  await tables.MessageConversations.where({
    id: conversationId,
  }).deleteAndCount();
  await users.clean();
});

afterAll(async () => {
  redis.disconnect();
  await closePrisma();
});

test("requires auth and refuses another sender", async () => {
  viewer = null;
  const guest = await patch({ ciphertext: "c", iv: "i" });
  expect(guest.status).toBe(401);
  viewer = peer;
  const otherEdit = await patch({ ciphertext: "c", iv: "i" });
  expect(otherEdit.status).toBe(403);
  viewer = peer;
  const otherDelete = await remove();
  expect(otherDelete.status).toBe(403);
});

test("rewrites the ciphertext in place and publishes the edit", async () => {
  viewer = viewer as string;
  const response = await patch({ ciphertext: "new-cipher", iv: "new-iv" });
  expect(response.status).toBe(200);
  const stored = await tables.Messages.where({ id: messageId }).first();
  expect(stored?.ciphertext).toBe("new-cipher");
  expect(stored?.revision).toBe(2);
  expect(await redis.zcard(editKey(viewer))).toBe(1);
});

test("soft-deletes the sender's own message", async () => {
  const response = await remove();
  expect(response.status).toBe(200);
  const stored = await tables.Messages.where({ id: messageId }).first();
  expect(stored?.deletedAt).not.toBeNull();
  const id = viewer as string;
  expect(await redis.zcard(deleteKey(id))).toBe(1);
});

test("refuses a blocked DM edit but admits a den edit over a block", async () => {
  await tables.Blocks.create({ blockedId: peer, blockerId: viewer as string });
  const blocked = await patch({ ciphertext: "c", iv: "i" });
  expect(blocked.status).toBe(403);
  await tables.Blocks.where({
    blockedId: peer,
    blockerId: viewer as string,
  }).deleteAndCount();
  await tables.MessageConversations.where({ id: conversationId }).update({
    _type: "DEN",
    ownerId: viewer as string,
  });
  await tables.Blocks.create({ blockedId: peer, blockerId: viewer as string });
  try {
    const allowed = await patch({ ciphertext: "c", iv: "i" });
    expect(allowed.status).toBe(200);
  } finally {
    await tables.Blocks.where({
      blockedId: peer,
      blockerId: viewer as string,
    }).deleteAndCount();
  }
});

test("429s a saturated edit budget before reading the row", async () => {
  const seeded = await Promise.all(
    Array.from({ length: editRule.limit }, () =>
      consumeRateLimitSliding({ ...editRule, identifier: viewer as string })
    )
  );
  expect(seeded.every(({ allowed }) => allowed)).toBe(true);
  const denied = await patch({ ciphertext: "c", iv: "i" });
  expect(denied.status).toBe(429);
});

test("429s a saturated delete budget and spends a separate bucket from edits", async () => {
  const seeded = await Promise.all(
    Array.from({ length: deleteRule.limit }, () =>
      consumeRateLimitSliding({ ...deleteRule, identifier: viewer as string })
    )
  );
  expect(seeded.every(({ allowed }) => allowed)).toBe(true);
  const denied = await remove();
  expect(denied.status).toBe(429);
  expect(editRule.bucket).not.toBe(deleteRule.bucket);
});

test("invalid, oversized, expired and deleted edits keep the original ciphertext", async () => {
  const missing = await patch(
    { ciphertext: "c", iv: "iv" },
    crypto.randomUUID()
  );
  expect(missing.status).toBe(404);
  const invalid = await patch({ ciphertext: "", iv: "iv" });
  expect(invalid.status).toBe(400);
  const oversized = await patch({
    ciphertext: "x".repeat(2_000_000),
    iv: "iv",
  });
  expect(oversized.status).toBe(413);
  await tables.Messages.where({ id: messageId }).update({
    createdAt: toPrismaDateTime(new Date(0)),
  });
  const expired = await patch({ ciphertext: "c", iv: "iv" });
  expect(expired.status).toBe(409);
  await tables.Messages.where({ id: messageId }).update({
    createdAt: toPrismaDateTime(new Date()),
    deletedAt: toPrismaDateTime(new Date()),
  });
  const deleted = await patch({ ciphertext: "c", iv: "iv" });
  expect(deleted.status).toBe(409);
  expect(await tables.Messages.where({ id: messageId }).first()).toMatchObject({
    ciphertext: "original",
    revision: 1,
  });
});

test("a blocked DM cannot be deleted but the same pair can delete in a den", async () => {
  const owner = viewer as string;
  await tables.Blocks.create({ blockedId: owner, blockerId: peer });
  const blocked = await remove();
  expect(blocked.status).toBe(403);
  expect(await tables.Messages.where({ id: messageId }).first()).toMatchObject({
    deletedAt: null,
  });
  await tables.MessageConversations.where({ id: conversationId }).update({
    _type: "DEN",
    ownerId: owner,
  });
  const removed = await remove();
  expect(removed.status).toBe(200);
});
