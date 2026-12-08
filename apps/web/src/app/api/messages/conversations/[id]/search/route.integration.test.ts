import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import { closePrisma, consumeRateLimit, prisma, redis } from "@asm/db";

import {
  clearSearchIndex,
  seedSearchIndex,
} from "@/lib/messages/test-support/search-index-fixture";
import { disposableUsers } from "@/lib/test-support/disposable-users";

// Service-backed coverage for POST conversation search.
// Unit keeps the Unicode contract, cursor, snapshot, epoch, and count-token
// contracts against doubles. This file proves auth, validation, the real
// fixed-window budget, and an empty-index 200 with honest incomplete coverage
// against stored rows.
if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error(
    "Run conversation search integration tests with bun run test --integration."
  );
}

const users = disposableUsers("Conversation search tests");
const tables = prisma.orm.public;
let viewer: string | null;
let conversationId: string;
const bucket = "message-search";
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
const { POST } = await import("./route");

function call(body: unknown) {
  return POST(
    new Request(
      `http://localhost/api/messages/conversations/${conversationId}/search`,
      {
        body: JSON.stringify(body),
        headers: { "Content-Type": "application/json" },
        method: "POST",
      }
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
  await clearSearchIndex(conversationId);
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

test("requires an authenticated member before searching", async () => {
  viewer = null;
  const response = await call({ query: "needle" });
  expect(response.status).toBe(401);
});

test("bounds bodies and applies the shared Unicode query contract", async () => {
  const tooLong = await call({ query: "x".repeat(300) });
  expect(tooLong.status).toBe(400);
  const tooShort = await call({ query: "a" });
  expect(tooShort.status).toBe(400);
});

test("returns a 200 with honest incomplete coverage on an empty index", async () => {
  const response = await call({ query: "needle" });
  expect(response.status).toBe(200);
  const body = (await response.json()) as {
    coverage: { complete: boolean };
    hits: unknown[];
  };
  expect(body.coverage.complete).toBe(false);
  expect(body.hits).toEqual([]);
});

test("429s a saturated account from real Redis", async () => {
  const id = viewer as string;
  for (let i = 0; i < 120; i += 1) {
    // oxlint-disable-next-line no-await-in-loop -- sequential fills keep the fixed-window count exact
    await consumeRateLimit({
      bucket,
      identifier: id,
      limit: 120,
      windowSeconds: 60,
    });
  }
  const response = await call({ query: "needle" });
  expect(response.status).toBe(429);
});

test("paginates verified indexed hits and requests a durable exact count", async () => {
  const account = viewer as string;
  const sender = await users.create();
  const records = await seedSearchIndex(conversationId, account, sender, 23);
  const first = await call({ query: "needle" });
  expect(first.status).toBe(200);
  const { hits, coverage, countToken, nextCursor, snapshotSequence } =
    await first.json();
  expect(coverage.complete).toBe(true);
  expect(countToken).toBeString();
  expect(hits.map(({ id }: { id: string }) => id)).toEqual(
    records.slice(0, 20).map(({ id }) => id)
  );
  expect(
    await tables.MessageSearchCountRequests.where({
      conversationId,
      userId: account,
    }).all()
  ).toHaveLength(1);

  await tables.MessageConversations.where({ id: conversationId }).update({
    changeSeq: 25,
  });
  const next = await call({ cursor: nextCursor, query: "needle" });
  expect(next.status).toBe(200);
  const page = await next.json();
  expect(page.snapshotSequence).toBe(snapshotSequence);
  expect(page.hits.map(({ id }: { id: string }) => id)).toEqual(
    records.slice(20).map(({ id }) => id)
  );

  await tables.MessageConversations.where({ id: conversationId }).update({
    membershipSeq: 1,
  });
  const invalid = await call({ cursor: nextCursor, query: "needle" });
  expect(invalid.status).toBe(409);
});

test("reports incomplete coverage after stored readability is revoked", async () => {
  const account = viewer as string;
  await seedSearchIndex(conversationId, account, await users.create(), 1);
  const complete = await call({ query: "needle" });
  const first = await complete.json();
  expect(first.coverage.complete).toBe(true);
  await tables.MessageSearchEpochReadability.where({
    conversationId,
    userId: account,
  }).deleteAndCount();
  const incomplete = await call({ query: "needle" });
  expect(incomplete.status).toBe(200);
  expect(await incomplete.json()).toMatchObject({
    countToken: null,
    coverage: { complete: false },
    hits: [],
  });
});

test("rejects an outsider and honors the server search switch", async () => {
  const original = viewer;
  viewer = await users.create();
  const outsider = await call({ query: "needle" });
  expect(outsider.status).toBe(404);
  viewer = original;
  process.env.MESSAGE_SEARCH_SERVER_ENABLED = "0";
  const disabled = await call({ query: "needle" });
  expect(disabled.status).toBe(503);
});
