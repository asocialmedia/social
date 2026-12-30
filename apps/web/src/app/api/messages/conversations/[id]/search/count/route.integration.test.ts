import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import {
  claimMessageSearchCountRequest,
  closePrisma,
  completeMessageSearchCountRequest,
  consumeRateLimit,
  keys,
  prisma,
  redis,
  requestMessageSearchCount,
  toPrismaDateTime,
} from "@asm/db";
import { MESSAGE_SEARCH_NORMALIZATION_VERSION } from "@asm/messages/search";

import { createMessageSearchCountToken } from "@/lib/messages/search-count-token";
import { disposableUsers } from "@/lib/test-support/disposable-users";

if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error(
    "Run search count integration tests with bun run test --integration."
  );
}

const users = disposableUsers("Search count tests");
const tables = prisma.orm.public;
let viewer: string | null;
let member: string;
let conversationId: string;
const bucket = "message-search-count";
const rateKey = (id: string) => {
  const window = Math.floor(Date.now() / 1000 / 60);
  return `ratelimit:${bucket}:${id}:${window}`;
};
const serverFlag = process.env.MESSAGE_SEARCH_SERVER_ENABLED;
const countFlag = process.env.MESSAGE_SEARCH_COUNT_ENABLED;

mock.module("@/lib/auth/session", () => ({
  getSessionCheckFromApi: () => ({
    result: viewer ? { user: { id: viewer } } : null,
  }),
}));
const { POST } = await import("./route");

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
  member = await users.create();
  viewer = member;
  ({ id: conversationId } = await tables.MessageConversations.create({
    pairKey: `${viewer}:${viewer}-peer`,
  }));
  await tables.MessageConversationMembers.create({
    conversationId,
    userId: member,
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
  await redis.del(rateKey(member));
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

async function countToken(exactCount?: number): Promise<string> {
  const stored = await requestMessageSearchCount({
    conversationId,
    expiresAt: new Date(Date.now() + 60_000),
    fragments: [{ grams: ["needle"], text: "needle" }],
    membershipSequence: 0,
    membershipWindows: [{ after: null, before: null }],
    normalizationVersion: MESSAGE_SEARCH_NORMALIZATION_VERSION,
    queryHash: "integration-query-hash",
    recoveryGeneration: 0,
    snapshotSequence: 0,
    userId: member,
  });
  if (exactCount !== undefined) {
    expect(await claimMessageSearchCountRequest(stored.id)).not.toBeNull();
    await completeMessageSearchCountRequest(stored.id, exactCount);
  }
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
  const token = await countToken();
  viewer = null;
  const response = await call(token);
  expect(response.status).toBe(401);
  expect(await redis.exists(rateKey(member))).toBe(0);

  viewer = await users.create();
  const outsider = await call(token);
  expect(outsider.status).toBe(404);
  await redis.del(rateKey(viewer));
});

test("returns pending without exposing the query", async () => {
  const token = await countToken();
  const response = await call(token);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ state: "pending" });
});

test("invalidates counts after a source sequence change", async () => {
  const token = await countToken(321);
  await tables.MessageConversations.where({ id: conversationId }).updateFirst({
    changeSeq: 5,
  });
  const response = await call(token);
  expect(await response.json()).toEqual({ state: "unavailable" });
});

test("returns the stored exact count only while the readable scope matches", async () => {
  const token = await countToken(321);
  const ready = await call(token);
  expect(ready.status).toBe(200);
  expect(await ready.json()).toEqual({ count: 321, state: "exact" });

  await tables.MessageSearchCoverage.where({ conversationId }).updateFirst({
    hasUnreadableMessages: true,
  });
  const unreadable = await call(token);
  expect(await unreadable.json()).toEqual({ state: "unavailable" });
});

test("invalidates a stored exact count after the reader recovers their keys", async () => {
  const token = await countToken(321);
  await tables.MessageSearchAccountState.create({
    recoveryGeneration: 1,
    userId: member,
  });
  const recovered = await call(token);
  expect(await recovered.json()).toEqual({ state: "unavailable" });
});

test("429s a saturated account from real Redis", async () => {
  for (let i = 0; i < 30; i += 1) {
    // oxlint-disable-next-line no-await-in-loop -- sequential fills keep the fixed-window count exact
    await consumeRateLimit({
      bucket,
      identifier: member,
      limit: 30,
      windowSeconds: 60,
    });
  }
  const token = await countToken();
  const response = await call(token);
  expect(response.status).toBe(429);
});
