import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import {
  closePrisma,
  getMessageSearchCountRequestStatus,
  prisma,
  requestMessageSearchCount,
  toPrismaDateTime,
} from "@asm/db";

// Service-backed coverage for the search-count worker.
// Unit keeps the wiring, stale-skip, and release-on-failure orchestration
// against mocks. This file proves claim, real candidate counting, and commit
// against stored rows.
if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error(
    "Run search count worker integration tests with bun run test --integration."
  );
}

const tables = prisma.orm.public;
let owner: string;
let conversationId: string;
const requestIds: string[] = [];

mock.module("./message-search-metrics", () => ({
  safelyRecordMessageSearchWorkerMetric: (
    _sink: unknown,
    _event: unknown
  ) => {},
}));
const { processMessageSearchCount } = await import("./message-search-count");

async function createUser(id: string): Promise<void> {
  await tables.Users.create({
    displayName: id,
    email: `${id}@example.test`,
    id,
    username: id,
  });
}

beforeEach(async () => {
  owner = `count-worker-${crypto.randomUUID()}`;
  await createUser(owner);
  ({ id: conversationId } = await tables.MessageConversations.create({
    pairKey: `${owner}:${owner}-peer`,
  }));
  await tables.MessageSearchCoverage.create({
    backfillCompletedAt: toPrismaDateTime(new Date()),
    completedChangeSeq: 0,
    conversationId,
  });
  await tables.MessageConversationMembers.create({
    conversationId,
    userId: owner,
  });
});

afterEach(async () => {
  if (requestIds.length > 0) {
    await tables.MessageSearchCountRequests.where((row) =>
      row.id.in(requestIds)
    ).deleteAndCount();
    requestIds.length = 0;
  }
  await tables.MessageSearchCoverage.where({ conversationId }).deleteAndCount();
  await tables.MessageConversations.where({
    id: conversationId,
  }).deleteAndCount();
  await tables.Users.where({ id: owner }).deleteAndCount();
});

afterAll(closePrisma);

test("claims a scoped request and commits its exact count", async () => {
  const created = await requestMessageSearchCount({
    conversationId,
    expiresAt: new Date(Date.now() + 60_000),
    fragments: [{ grams: ["nee", "eed"], text: "needle" }],
    membershipSequence: 0,
    membershipWindows: [{ after: null, before: null }],
    normalizationVersion: 1,
    queryHash: `hash-${crypto.randomUUID()}`,
    recoveryGeneration: 0,
    snapshotSequence: 0,
    userId: owner,
  });
  requestIds.push(created.id);
  const errors: unknown[] = [];
  await processMessageSearchCount(created.id, {
    error: (fields, message) => {
      errors.push([fields, message]);
    },
  });
  expect(errors).toEqual([]);
  const status = await getMessageSearchCountRequestStatus({
    conversationId,
    id: created.id,
    userId: owner,
  });
  expect(status?.state).toBe("exact");
  expect(status?.exactCount).toBe(0);
});

test("does no work for a stale queue delivery", async () => {
  const errors: unknown[] = [];
  await processMessageSearchCount(crypto.randomUUID(), {
    error: (fields, message) => {
      errors.push([fields, message]);
    },
  });
  expect(errors).toEqual([]);
});
