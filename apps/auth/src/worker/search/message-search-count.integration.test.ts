import { afterAll, afterEach, beforeEach, expect, test } from "bun:test";

import {
  closePrisma,
  getMessageSearchCountRequestStatus,
  prisma,
  requestMessageSearchCount,
  toPrismaDateTime,
} from "@asm/db";
import { Client } from "pg";

import { processMessageSearchCount } from "./message-search-count";
import type { MessageSearchWorkerMetricEvent } from "./message-search-metrics";

if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error(
    "Run search count worker integration tests with bun run test --integration."
  );
}

const tables = prisma.orm.public;
let owner: string;
let conversationId: string;
const requestIds: string[] = [];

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

async function requestExactCount() {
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
  return created.id;
}

function observeWorker() {
  const errors: unknown[] = [];
  const metrics: MessageSearchWorkerMetricEvent[] = [];
  return {
    errors,
    metrics,
    run: (id: string) =>
      processMessageSearchCount(
        id,
        { error: (fields, message) => errors.push([fields, message]) },
        { record: (event) => metrics.push(event) }
      ),
  };
}

test("claims a scoped request and commits its exact count", async () => {
  const id = await requestExactCount();
  const worker = observeWorker();
  await worker.run(id);
  expect(worker.errors).toEqual([]);
  expect(worker.metrics).toMatchObject([
    { job: "count", outcome: "completed", queueAgeMs: expect.any(Number) },
  ]);
  const status = await getMessageSearchCountRequestStatus({
    conversationId,
    id,
    userId: owner,
  });
  expect(status?.state).toBe("exact");
  expect(status?.exactCount).toBe(0);
});

test("skips stale and duplicate queue deliveries", async () => {
  const id = await requestExactCount();
  const worker = observeWorker();
  await worker.run(id);
  await worker.run(id);
  await worker.run(crypto.randomUUID());
  expect(worker.errors).toEqual([]);
  expect(worker.metrics.map(({ outcome }) => outcome)).toEqual([
    "completed",
    "skipped",
    "skipped",
  ]);
  expect(
    await tables.MessageSearchCountRequests.where({ id }).first()
  ).toMatchObject({ attempts: 1, exactCount: 0, state: "exact" });
});

test("releases the durable lease when PostgreSQL cancels the count", async () => {
  const id = await requestExactCount();
  const worker = observeWorker();
  const blocker = new Client({ connectionString: process.env.DATABASE_URL });
  await blocker.connect();

  try {
    await blocker.query("BEGIN");
    await blocker.query(
      "LOCK TABLE public.message_search_terms IN ACCESS EXCLUSIVE MODE NOWAIT"
    );
    const outcome = (async () => {
      try {
        await worker.run(id);
        return { error: null };
      } catch (error) {
        return { error };
      }
    })();
    try {
      const deadline = Date.now() + 5000;
      let cancelled = false;
      while (!cancelled && Date.now() < deadline) {
        // oxlint-disable-next-line no-await-in-loop -- wait until this lock blocks the count query
        const { rows } = await blocker.query<{ cancelled: boolean }>(`
          SELECT pg_cancel_backend(waiting.pid) AS cancelled
          FROM pg_locks AS waiting
          WHERE waiting.relation = 'public.message_search_terms'::regclass
            AND NOT waiting.granted
            AND pg_backend_pid() = ANY(pg_blocking_pids(waiting.pid))
        `);
        cancelled = rows.some((row) => row.cancelled);
        if (!cancelled) {
          // oxlint-disable-next-line no-await-in-loop -- avoid a busy poll
          await Bun.sleep(20);
        }
      }
      expect(cancelled).toBe(true);
    } finally {
      await blocker.query("ROLLBACK");
      const { error } = await outcome;
      expect(error).toMatchObject({
        message: expect.stringContaining("canceling statement"),
      });
    }
  } finally {
    await blocker.end();
  }

  expect(worker.errors).toEqual([
    [{ requestId: id }, "DM search count processing failed"],
  ]);
  expect(worker.metrics).toMatchObject([
    { job: "count", outcome: "retry", queueAgeMs: expect.any(Number) },
  ]);
  expect(
    await tables.MessageSearchCountRequests.where({ id }).first()
  ).toMatchObject({ attempts: 1, leaseUntil: null, state: "pending" });

  await worker.run(id);
  expect(
    await tables.MessageSearchCountRequests.where({ id }).first()
  ).toMatchObject({ attempts: 2, exactCount: 0, state: "exact" });
});
