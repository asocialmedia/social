import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import {
  closePrisma,
  closeQueueConnections,
  consumeRateLimit,
  getQueue,
  MESSAGE_SEARCH_BACKFILL_QUEUE,
  MESSAGE_SEARCH_COUNT_QUEUE,
  prisma,
  redis,
  toPrismaDateTime,
} from "@asm/db";

import {
  clearSearchIndex,
  seedSearchIndex,
} from "@/lib/messages/test-support/search-index-fixture";
import { disposableUsers } from "@/lib/test-support/disposable-users";

// Service-backed coverage for POST conversation search.
// Exercise search metadata, cursor scopes, coverage, and queued counts through the disposable services.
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
  getSessionCheckFromApi: () => ({
    result: viewer ? { user: { id: viewer } } : null,
  }),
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
  const counts = await tables.MessageSearchCountRequests.where({
    conversationId,
  }).all();
  await Promise.all(
    counts.map(({ id }) =>
      getQueue(MESSAGE_SEARCH_COUNT_QUEUE).remove(`dm-search-count-${id}`)
    )
  );
  await getQueue(MESSAGE_SEARCH_BACKFILL_QUEUE).remove(
    `dm-search-backfill-${conversationId}-null`
  );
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
  await closeQueueConnections();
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
  const oversized = await call({ query: "x".repeat(16_385) });
  expect(oversized.status).toBe(413);
  const tooShort = await call({ query: "😀" });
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
  const queued = await getQueue(MESSAGE_SEARCH_BACKFILL_QUEUE).getJob(
    `dm-search-backfill-${conversationId}-null`
  );
  expect(queued?.data).toMatchObject({ conversationId });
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
  const requests = await tables.MessageSearchCountRequests.where({
    conversationId,
    userId: account,
  }).all();
  expect(requests).toHaveLength(1);
  const request = requests.at(0);
  const queued = await getQueue(MESSAGE_SEARCH_COUNT_QUEUE).getJob(
    `dm-search-count-${request?.id}`
  );
  expect(queued?.data).toMatchObject({ requestId: request?.id });

  await tables.MessageConversations.where({ id: conversationId }).updateFirst({
    changeSeq: 25,
  });
  const next = await call({ cursor: nextCursor, query: "needle" });
  expect(next.status).toBe(200);
  const page = await next.json();
  expect(page.snapshotSequence).toBe(snapshotSequence);
  expect(page.hits.map(({ id }: { id: string }) => id)).toEqual(
    records.slice(20).map(({ id }) => id)
  );

  await tables.MessageConversations.where({ id: conversationId }).updateFirst({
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
  expect(first).toHaveProperty("totalMatches", 1);
  expect(first.countToken).toBeNull();
  expect(first.hits[0]).toMatchObject({ revision: 1 });
  expect(first.hits[0]).not.toHaveProperty("ciphertext");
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

test("coverage can settle without becoming complete, and pending work stays paused when disabled", async () => {
  await seedSearchIndex(
    conversationId,
    viewer as string,
    await users.create(),
    1
  );
  await tables.MessageSearchCoverage.where({ conversationId }).updateFirst({
    hasUnreadableMessages: true,
  });
  const unsettledContent = await call({ query: "needle" });
  expect(await unsettledContent.json()).toMatchObject({
    countToken: null,
    coverage: { complete: false, settled: true, unrecoverableEpochs: 0 },
  });
  await tables.MessageSearchEpochReadability.where({
    conversationId,
    userId: viewer as string,
  }).updateFirst({ readable: false });
  const unavailable = await call({ query: "needle" });
  expect(await unavailable.json()).toMatchObject({
    coverage: { complete: false, settled: true, unrecoverableEpochs: 1 },
  });
  process.env.MESSAGE_SEARCH_BACKFILL_ENABLED = "0";
  await tables.MessageSearchCoverage.where({ conversationId }).updateFirst({
    backfillCompletedAt: null,
  });
  const paused = await call({ query: "needle" });
  expect(await paused.json()).toMatchObject({
    countToken: null,
    coverage: { complete: false, paused: true, settled: false },
  });
  expect(
    await getQueue(MESSAGE_SEARCH_BACKFILL_QUEUE).getJob(
      `dm-search-backfill-${conversationId}-null`
    )
  ).toBeUndefined();
});

test("refreshes the same snapshot and queues an exact count only after coverage settles", async () => {
  const account = viewer as string;
  await seedSearchIndex(conversationId, account, await users.create(), 21);
  await tables.MessageSearchCoverage.where({ conversationId }).updateFirst({
    backfillCompletedAt: null,
  });
  const response = await call({ query: "needle" });
  const first = await response.json();
  expect(response.status).toBe(200);
  expect(first.countToken).toBeNull();
  expect(first.snapshotToken).toBeString();
  await tables.MessageSearchCoverage.where({ conversationId }).updateFirst({
    backfillCompletedAt: toPrismaDateTime(new Date()),
  });
  await tables.MessageConversations.where({ id: conversationId }).updateFirst({
    changeSeq: 25,
  });
  const refreshed = await call({
    query: "needle",
    snapshot: first.snapshotToken,
  });
  const second = await refreshed.json();
  expect(refreshed.status).toBe(200);
  expect(second.countToken).toBeString();
  expect(second.snapshotToken).toBe(first.snapshotToken);
  expect(second.hits).toEqual(first.hits);
  expect(second.coverage.snapshotSequence).toBe(21);
  const ambiguous = await call({
    cursor: second.nextCursor,
    query: "needle",
    snapshot: first.snapshotToken,
  });
  expect(ambiguous.status).toBe(400);
  await tables.MessageSearchAccountState.create({
    recoveryGeneration: 3,
    userId: account,
  });
  const staleSnapshot = await call({
    query: "needle",
    snapshot: first.snapshotToken,
  });
  const staleCursor = await call({
    cursor: second.nextCursor,
    query: "needle",
  });
  expect(staleSnapshot.status).toBe(409);
  expect(staleCursor.status).toBe(409);
});

test("reverse cursors restore adjacent pages and refuse a sequence beyond the current snapshot", async () => {
  await seedSearchIndex(
    conversationId,
    viewer as string,
    await users.create(),
    61
  );
  const read = async (cursor?: string) => {
    const response = await call({ cursor, query: "needle" });
    expect(response.status).toBe(200);
    return await response.json();
  };
  const first = await read();
  const second = await read(first.nextCursor);
  const third = await read(second.nextCursor);
  expect(first.previousCursor).toBeNull();
  expect(second.hits).toHaveLength(20);
  expect(third.hits).toHaveLength(20);
  const previous = await read(third.previousCursor);
  expect(previous.hits).toEqual(second.hits);
  const head = await read(previous.previousCursor);
  expect(head.hits).toEqual(first.hits);
  await tables.MessageConversations.where({ id: conversationId }).updateFirst({
    changeSeq: 60,
  });
  const futureCursor = await call({
    cursor: first.nextCursor,
    query: "needle",
  });
  expect(futureCursor.status).toBe(409);
});

test("an indexing pause hides existing results and resuming restores them", async () => {
  const previous = process.env.MESSAGE_SEARCH_INDEXING_ENABLED;
  await seedSearchIndex(
    conversationId,
    viewer as string,
    await users.create(),
    1
  );
  try {
    process.env.MESSAGE_SEARCH_INDEXING_ENABLED = "0";
    const paused = await call({ query: "needle" });
    expect(paused.status).toBe(503);
    process.env.MESSAGE_SEARCH_INDEXING_ENABLED = "1";
    const resumed = await call({ query: "needle" });
    expect(resumed.status).toBe(200);
    expect(await resumed.json()).toMatchObject({ hits: [expect.anything()] });
  } finally {
    if (previous === undefined) {
      delete process.env.MESSAGE_SEARCH_INDEXING_ENABLED;
    } else {
      process.env.MESSAGE_SEARCH_INDEXING_ENABLED = previous;
    }
  }
});
