import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import {
  MESSAGE_SEARCH_BACKFILL_QUEUE,
  closePrisma,
  closeQueueConnections,
  fromPrismaDateTime,
  getQueue,
  keys,
  prisma,
  redis,
  toPrismaDateTime,
} from "@asm/db";
import { SQL } from "bun";

import { DEN_MESSAGE_IDENTITY_REFRESH_RATE_LIMIT } from "@/lib/messages/den-rate-limit";
import { disposableUsers } from "@/lib/test-support/disposable-users";

const users = disposableUsers("Message identity tests");
const tables = prisma.orm.public;
const stamp = new Date("2026-01-02T00:00:00.000Z");
const rule = DEN_MESSAGE_IDENTITY_REFRESH_RATE_LIMIT;
const backup = {
  encryptedPrivateKey: "old-iv.old-ciphertext",
  kdfIterations: 600_000,
  masterKeyHash: "a".repeat(64),
  publicKey: "identity-public-key",
  salt: "old-salt",
};
const refresh = {
  encryptedPrivateKey: "new-iv.new-ciphertext",
  expectedUpdatedAt: stamp.toISOString(),
  kdfIterations: 100_000,
  masterKeyHash: "b".repeat(64),
  publicKey: backup.publicKey,
  salt: "new-salt",
};
let viewer: string | null;
let owner: string;
let peer: string;
let conversation: string | undefined;

mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => (viewer ? { user: { id: viewer } } : null),
}));
const { DELETE, GET, PATCH, POST } = await import("./route");

beforeEach(async () => {
  [owner, peer] = await Promise.all([users.create(), users.create()]);
  viewer = owner;
  conversation = undefined;
});
afterEach(async () => {
  await redis.del(rateKey());
  if (conversation) {
    const where = { conversationId: conversation };
    await Promise.all([
      tables.MessageSearchCoverage.where(where).deleteAndCount(),
      tables.MessageConversationChanges.where(where).deleteAndCount(),
      queue().remove(jobId(conversation)),
    ]);
    await tables.MessageConversations.where({
      id: conversation,
    }).deleteAndCount();
  }
  await tables.MessageSearchAccountState.where((row) =>
    row.userId.in([owner, peer])
  ).deleteAndCount();
  await users.clean();
});
afterAll(async () => {
  await closeQueueConnections();
  redis.disconnect();
  await closePrisma();
});

const rateKey = () => `ratelimit:${rule.bucket}:${owner}:sliding`;
const queue = () => getQueue(MESSAGE_SEARCH_BACKFILL_QUEUE);
const jobId = (id: string) => `dm-search-backfill-${id}-null`;

function request(handler: typeof POST, body: unknown) {
  return handler(
    new Request("http://localhost/api/messages/identity", {
      body: typeof body === "string" ? body : JSON.stringify(body),
      headers: { "content-type": "application/json" },
      method: handler === PATCH ? "PATCH" : "POST",
    })
  );
}
const identity = (userId = owner) =>
  tables.MessageIdentities.where({ userId }).first();
const storeBackup = (
  userId = owner,
  masterKeyHash: string | null = backup.masterKeyHash
) =>
  tables.MessageIdentities.create({
    ...backup,
    masterKeyHash,
    updatedAt: toPrismaDateTime(stamp),
    userId,
  });

async function createConversation() {
  const { id } = await tables.MessageConversations.create({ changeSeq: 7 });
  conversation = id;
  await tables.MessageConversationMembers.createAll(
    [owner, peer].map((userId) => ({ conversationId: id, userId }))
  );
  return id;
}

test("requires authentication for every identity operation", async () => {
  viewer = null;
  const results = await Promise.all([
    GET(),
    request(POST, backup),
    request(PATCH, refresh),
    DELETE(),
  ]);
  expect(results.map(({ status }) => status)).toEqual([401, 401, 401, 401]);
  expect(await redis.exists(rateKey())).toBe(0);
});

test("returns no identity for missing or legacy rows while preserving the durable generation", async () => {
  await tables.MessageSearchAccountState.create({
    recoveryGeneration: 5,
    userId: owner,
  });
  const missing = await GET();
  expect(await missing.json()).toEqual({
    identity: null,
    recoveryGeneration: 5,
  });
  await storeBackup(owner, null);
  const legacy = await GET();
  expect(await legacy.json()).toEqual({
    identity: null,
    recoveryGeneration: 5,
  });
});

test("validates backup fields and creates a readable identity without permitting replacement", async () => {
  const { masterKeyHash, ...legacy } = backup;
  const invalid = await Promise.all([
    request(POST, "{"),
    request(POST, { publicKey: "pub" }),
    request(POST, legacy),
  ]);
  expect(invalid.map(({ status }) => status)).toEqual([400, 400, 400]);
  expect(await identity()).toBeNull();
  const created = await request(POST, backup);
  expect(created.status).toBe(200);
  expect(await identity()).toMatchObject({
    masterKeyHash,
    publicKey: backup.publicKey,
    userId: owner,
  });
  const read = await GET();
  expect(await read.json()).toMatchObject({
    identity: {
      ...backup,
      createdAt: expect.any(String),
      updatedAt: expect.any(String),
    },
    recoveryGeneration: 0,
  });
  const conflicts = await Promise.all([
    request(POST, backup),
    request(POST, { ...backup, publicKey: "replacement" }),
  ]);
  expect(conflicts.map(({ status }) => status)).toEqual([409, 409]);
  expect(await identity()).toMatchObject(backup);
});

test("maps a real concurrent PostgreSQL primary-key conflict to 409", async () => {
  await using sql = new SQL(keys.DATABASE_URL);
  const began = Promise.withResolvers<undefined>();
  const commit = Promise.withResolvers<undefined>();
  const competing = sql.begin(async (tx) => {
    await tx`
      INSERT INTO message_identities ("userId", "publicKey", "encryptedPrivateKey", "masterKeyHash", "salt", "kdfIterations")
      VALUES (${owner}, ${backup.publicKey}, ${backup.encryptedPrivateKey}, ${backup.masterKeyHash}, ${backup.salt}, ${backup.kdfIterations})
    `;
    began.resolve();
    await commit.promise;
  });
  let attempted: Promise<Response> | undefined;
  try {
    await Promise.race([began.promise, competing]);
    attempted = request(POST, { ...backup, publicKey: "second-key" });
    const deadline = Date.now() + 2000;
    let blocked = false;
    while (!blocked && Date.now() < deadline) {
      // oxlint-disable-next-line no-await-in-loop
      const [activity] = await sql<{ waiting: boolean }[]>`
        SELECT EXISTS (
          SELECT 1 FROM pg_stat_activity
          WHERE wait_event = 'transactionid' AND query ILIKE '%INSERT%message_identities%'
        ) AS waiting
      `;
      blocked = activity.waiting;
      if (!blocked) {
        // oxlint-disable-next-line no-await-in-loop
        await Bun.sleep(20);
      }
    }
    expect(blocked).toBe(true);
  } finally {
    commit.resolve();
    await competing;
  }
  if (!attempted) {
    throw new Error("Expected the route to attempt its write");
  }
  const response = await attempted;
  expect(response.status).toBe(409);
  expect(await identity()).toMatchObject(backup);
});

test("enforces refresh quota and validates timestamp and byte limits before updates", async () => {
  await storeBackup();
  const invalid = await request(PATCH, {
    ...refresh,
    expectedUpdatedAt: "invalid",
  });
  const oversized = await request(PATCH, {
    ...refresh,
    encryptedPrivateKey: "x".repeat(130 * 1024),
  });
  expect([invalid.status, oversized.status]).toEqual([400, 413]);
  expect(await redis.zcard(rateKey())).toBe(2);

  const now = Date.now();
  await redis.zadd(
    rateKey(),
    ...Array.from({ length: rule.limit - 2 }, (_, index) => [
      now,
      `seed-${index}`,
    ]).flat()
  );
  const denied = await request(PATCH, refresh);
  expect(denied.status).toBe(429);
  expect(Number(denied.headers.get("retry-after"))).toBeGreaterThan(0);
  expect(await identity()).toMatchObject(backup);
});

test("refreshes the backup transactionally, restarts unreadable history and enqueues recovery", async () => {
  const id = await createConversation();
  await Promise.all([
    storeBackup(),
    tables.MessageSearchAccountState.create({
      recoveryGeneration: 5,
      userId: owner,
    }),
    tables.MessageSearchCoverage.create({
      backfillCompletedAt: toPrismaDateTime(stamp),
      backfillCursorCreatedAt: toPrismaDateTime(stamp),
      backfillCursorMessageId: "old-cursor",
      conversationId: id,
      hasUnreadableMessages: true,
    }),
  ]);
  const wrongKey = await request(PATCH, { ...refresh, publicKey: "incorrect" });
  expect(wrongKey.status).toBe(409);
  expect(await queue().getJob(jobId(id))).toBeUndefined();

  const results = await Promise.all([
    request(PATCH, refresh),
    request(PATCH, refresh),
  ]);
  expect(results.map(({ status }) => status).toSorted()).toEqual([200, 409]);
  const winner = results.find(({ status }) => status === 200);
  if (!winner) {
    throw new Error("Expected a committed refresh");
  }
  const { recoveryGeneration, updatedAt } = await winner.json();
  expect(recoveryGeneration).toBe(6);
  expect(updatedAt).toBeString();
  const row = await identity();
  if (!row) {
    throw new Error("Expected a refreshed backup");
  }
  const { expectedUpdatedAt, ...changedFields } = refresh;
  expect(row).toMatchObject(changedFields);
  expect(Date.parse(updatedAt)).toBeGreaterThan(Date.parse(expectedUpdatedAt));
  expect(fromPrismaDateTime(row.updatedAt).toISOString()).toBe(updatedAt);
  expect(
    await tables.MessageSearchCoverage.where({ conversationId: id }).first()
  ).toMatchObject({
    backfillCompletedAt: null,
    backfillCursorMessageId: null,
    backfillThroughSequence: 8,
  });
  const deadline = Date.now() + 2000;
  let job = await queue().getJob(jobId(id));
  while (!job && Date.now() < deadline) {
    // oxlint-disable-next-line no-await-in-loop
    await Bun.sleep(20);
    // oxlint-disable-next-line no-await-in-loop
    job = await queue().getJob(jobId(id));
  }
  expect(job?.data).toEqual({ conversationId: id });
});

test("reset removes only the caller's identity and wraps and increments its durable generation", async () => {
  const id = await createConversation();
  await Promise.all([
    storeBackup(),
    storeBackup(peer),
    tables.MessageSearchAccountState.createAll([
      { recoveryGeneration: 5, userId: owner },
      { recoveryGeneration: 2, userId: peer },
    ]),
    tables.MessageConversationKeys.createAll([
      {
        conversationId: id,
        encryptedKey: "wrap-1",
        iv: "iv",
        ownerUserId: owner,
        version: 1,
      },
      {
        conversationId: id,
        encryptedKey: "wrap-2",
        iv: "iv",
        ownerUserId: owner,
        version: 2,
      },
      {
        conversationId: id,
        encryptedKey: "peer-wrap",
        iv: "iv",
        ownerUserId: peer,
        version: 1,
      },
    ]),
  ]);
  const response = await DELETE();
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    ok: true,
    recoveryGeneration: 6,
    removedKeys: 2,
  });
  expect(await identity()).toBeNull();
  expect(await identity(peer)).toMatchObject(backup);
  expect(
    await tables.MessageConversationKeys.where({ conversationId: id })
      .select("ownerUserId")
      .all()
  ).toEqual([{ ownerUserId: peer }]);
  expect(
    await tables.MessageSearchAccountState.where({ userId: peer }).first()
  ).toMatchObject({ recoveryGeneration: 2 });
  const saved = await GET();
  expect(await saved.json()).toEqual({ identity: null, recoveryGeneration: 6 });
});
