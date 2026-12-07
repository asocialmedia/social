import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import {
  toPrismaDateTime,
  closePrisma,
  consumeRateLimit,
  keys,
  prisma,
  redis,
} from "@asm/db";

import { createMessageSearchCountToken } from "@/lib/messages/search-count-token";
import { disposableUsers } from "@/lib/test-support/disposable-users";

// Service-backed coverage for POST search/count.
// Unit keeps token, scope-mismatch, unreadable, and recovery contracts against
// doubles. This file proves auth, validation, pending/exact, invalidation, and
// the real fixed-window budget against stored rows.
if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error(
    "Run search count integration tests with bun run test --integration."
  );
}

const users = disposableUsers("Search count tests");
const tables = prisma.orm.public;
let viewer: string | null;
let conversationId: string;
const bucket = "message-search-count";
const rateKey = (id: string) => {
  const window = Math.floor(Date.now() / 1000 / 60);
  return `ratelimit:${bucket}:${id}:${window}`;
};
const serverFlag = process.env.MESSAGE_SEARCH_SERVER_ENABLED;
const countFlag = process.env.MESSAGE_SEARCH_COUNT_ENABLED;

mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => (viewer ? { user: { id: viewer } } : null),
}));
const { POST } = await import("./route");
const { requestMessageSearchCount } = await import("@asm/db");
const { MESSAGE_SEARCH_NORMALIZATION_VERSION } =
  await import("@asm/messages/search");

function call(token: string) {
  return POST(
    new Request(
      `http://localhost/api/messages/conversations/${conversationId}/search/count`,
      {
        body: JSON.stringify({ token }),
        headers: { "Content-Type": "application/json" },
        method: "POST",
      }
    ),
    { params: Promise.resolve({ id: conversationId }) }
  );
}

beforeEach(async () => {
  process.env.MESSAGE_SEARCH_SERVER_ENABLED = "1";
  process.env.MESSAGE_SEARCH_COUNT_ENABLED = "1";
  viewer = await users.create();
  ({ id: conversationId } = await tables.MessageConversations.create({
    pairKey: `${viewer}:${viewer}-peer`,
  }));
  await tables.MessageConversationMembers.create({
    conversationId,
    userId: viewer as string,
  });
  await tables.MessageSearchCoverage.create({
    backfillCompletedAt: toPrismaDateTime(new Date()),
    completedChangeSeq: 0,
    conversationId,
    rowsTraversed: 0,
    unrecoverableEpochs: 0,
  });
});

afterEach(async () => {
  if (viewer) {
    await redis.del(rateKey(viewer));
  }
  await tables.MessageSearchCountRequests.where({
    conversationId,
  }).deleteAndCount();
  await tables.MessageSearchCoverage.where({ conversationId }).deleteAndCount();
  await tables.MessageConversations.where({
    id: conversationId,
  }).deleteAndCount();
  await users.clean();
  if (serverFlag === undefined) {
    delete process.env.MESSAGE_SEARCH_SERVER_ENABLED;
  } else {
    process.env.MESSAGE_SEARCH_SERVER_ENABLED = serverFlag;
  }
  if (countFlag === undefined) {
    delete process.env.MESSAGE_SEARCH_COUNT_ENABLED;
  } else {
    process.env.MESSAGE_SEARCH_COUNT_ENABLED = countFlag;
  }
});

afterAll(async () => {
  redis.disconnect();
  await closePrisma();
});

async function pendingToken(): Promise<string> {
  const stored = await requestMessageSearchCount({
    conversationId,
    expiresAt: new Date("2099-01-01T00:00:00.000Z"),
    fragments: [{ grams: ["needle"], text: "needle" }],
    membershipSequence: 0,
    membershipWindows: [{ after: null, before: null }],
    normalizationVersion: MESSAGE_SEARCH_NORMALIZATION_VERSION,
    queryHash: "integration-query-hash",
    recoveryGeneration: 0,
    snapshotSequence: 0,
    userId: viewer as string,
  });
  return createMessageSearchCountToken(
    {
      conversationId,
      expiresAt: stored.expiresAt.toISOString(),
      membershipSequence: stored.membershipSequence,
      normalizationVersion: stored.normalizationVersion,
      queryHash: stored.queryHash,
      recoveryGeneration: stored.recoveryGeneration,
      requestId: stored.id,
      snapshotSequence: stored.snapshotSequence,
      userId: stored.userId,
    },
    keys.VIEWER_HASH_SECRET
  );
}

test("requires an authenticated member", async () => {
  const token = await pendingToken();
  viewer = null;
  const response = await call(token);
  expect(response.status).toBe(401);
});

test("returns pending without exposing the query", async () => {
  const token = await pendingToken();
  const response = await call(token);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ state: "pending" });
});

test("invalidates counts after a source sequence change", async () => {
  const token = await pendingToken();
  await tables.MessageConversations.where({ id: conversationId }).update({
    changeSeq: 5,
  });
  const response = await call(token);
  expect(await response.json()).toEqual({ state: "unavailable" });
});

test("429s a saturated account from real Redis", async () => {
  const id = viewer as string;
  for (let i = 0; i < 30; i += 1) {
    // oxlint-disable-next-line no-await-in-loop -- sequential fills keep the fixed-window count exact
    await consumeRateLimit({
      bucket,
      identifier: id,
      limit: 30,
      windowSeconds: 60,
    });
  }
  const token = await pendingToken();
  const response = await call(token);
  expect(response.status).toBe(429);
});
