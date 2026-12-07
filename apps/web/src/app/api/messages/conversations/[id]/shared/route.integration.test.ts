import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import { closePrisma, consumeRateLimit, prisma, redis } from "@asm/db";

import { disposableUsers } from "@/lib/test-support/disposable-users";

// Service-backed coverage for GET shared references.
// Unit keeps the cursor, window, stint, and coverage-settled contracts against
// doubles. This file proves auth, validation, the real fixed-window budget, and
// an empty-index 200 against stored rows.
if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error(
    "Run shared references integration tests with bun run test --integration."
  );
}

const users = disposableUsers("Shared references tests");
const tables = prisma.orm.public;
let viewer: string | null;
let conversationId: string;
const bucket = "message-shared-references";
const rateKey = (id: string) => {
  const window = Math.floor(Date.now() / 1000 / 60);
  return `ratelimit:${bucket}:${id}:${window}`;
};
const flags = {
  backfill: process.env.MESSAGE_SEARCH_BACKFILL_ENABLED,
  count: process.env.MESSAGE_SEARCH_COUNT_ENABLED,
  server: process.env.MESSAGE_SEARCH_SERVER_ENABLED,
};

mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => (viewer ? { user: { id: viewer } } : null),
}));
const { GET } = await import("./route");

function call(query = "?kind=media&limit=1") {
  return GET(
    new Request(
      `http://localhost/api/messages/conversations/${conversationId}/shared${query}`
    ),
    { params: Promise.resolve({ id: conversationId }) }
  );
}

beforeEach(async () => {
  process.env.MESSAGE_SEARCH_SERVER_ENABLED = "1";
  process.env.MESSAGE_SEARCH_BACKFILL_ENABLED = "1";
  process.env.MESSAGE_SEARCH_COUNT_ENABLED = "1";
  viewer = await users.create();
  ({ id: conversationId } = await tables.MessageConversations.create({
    pairKey: `${viewer}:${viewer}-peer`,
  }));
  await tables.MessageConversationMembers.create({
    conversationId,
    userId: viewer as string,
  });
});

afterEach(async () => {
  if (viewer) {
    await redis.del(rateKey(viewer));
  }
  await tables.MessageConversations.where({
    id: conversationId,
  }).deleteAndCount();
  await users.clean();
  if (flags.server === undefined) {
    delete process.env.MESSAGE_SEARCH_SERVER_ENABLED;
  } else {
    process.env.MESSAGE_SEARCH_SERVER_ENABLED = flags.server;
  }
  if (flags.backfill === undefined) {
    delete process.env.MESSAGE_SEARCH_BACKFILL_ENABLED;
  } else {
    process.env.MESSAGE_SEARCH_BACKFILL_ENABLED = flags.backfill;
  }
  if (flags.count === undefined) {
    delete process.env.MESSAGE_SEARCH_COUNT_ENABLED;
  } else {
    process.env.MESSAGE_SEARCH_COUNT_ENABLED = flags.count;
  }
});

afterAll(async () => {
  redis.disconnect();
  await closePrisma();
});

test("rejects unauthorized, invalid type, and malformed cursors", async () => {
  viewer = null;
  const guest = await call();
  expect(guest.status).toBe(401);
  viewer = await users.create();
  await tables.MessageConversationMembers.create({
    conversationId,
    userId: viewer as string,
  });
  const invalidKind = await call("?kind=other");
  expect(invalidKind.status).toBe(400);
  const invalidCursor = await call("?kind=media&cursor=invalid");
  expect(invalidCursor.status).toBe(400);
  await tables.MessageConversationMembers.where({
    conversationId,
    userId: viewer as string,
  }).deleteAndCount();
  const missing = await call();
  expect(missing.status).toBe(404);
});

test("returns a 200 with an empty page on an empty index", async () => {
  const response = await call();
  expect(response.status).toBe(200);
  const body = (await response.json()) as { items: unknown[] };
  expect(body.items).toEqual([]);
});

test("429s a saturated account from real Redis", async () => {
  const id = viewer as string;
  const member = await tables.MessageConversationMembers.where({
    conversationId,
    userId: id,
  }).first();
  if (!member) {
    await tables.MessageConversationMembers.create({
      conversationId,
      userId: id,
    });
  }
  for (let i = 0; i < 120; i += 1) {
    // oxlint-disable-next-line no-await-in-loop -- sequential fills keep the fixed-window count exact
    await consumeRateLimit({
      bucket,
      identifier: id,
      limit: 120,
      windowSeconds: 60,
    });
  }
  const response = await call();
  expect(response.status).toBe(429);
});
