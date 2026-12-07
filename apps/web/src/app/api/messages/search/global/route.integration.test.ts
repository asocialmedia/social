import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import {
  closePrisma,
  consumeRateLimit,
  prisma,
  redis,
  toPrismaDateTime,
} from "@asm/db";
import { messageSearchGramKeys } from "@asm/messages/search";

import { seedVerifiedMessageEpochFixture } from "@/lib/messages/test-support/epoch-readability-fixture";
import { disposableUsers } from "@/lib/test-support/disposable-users";

if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error(
    "Run global search integration tests with bun run test --integration."
  );
}

const users = disposableUsers("Global search tests");
const tables = prisma.orm.public;
let viewer: string | null;
let account: string;
let conversationId: string | undefined;
const manifestKey = () => `messages:global-search:v2:${account}`;
const bucket = "message-global-search";
const rateKey = (id: string) => {
  const window = Math.floor(Date.now() / 1000 / 60);
  return `ratelimit:${bucket}:${id}:${window}`;
};
const flags = {
  backfill: process.env.MESSAGE_SEARCH_BACKFILL_ENABLED,
  count: process.env.MESSAGE_SEARCH_COUNT_ENABLED,
  global: process.env.MESSAGE_SEARCH_GLOBAL_ENABLED,
  server: process.env.MESSAGE_SEARCH_SERVER_ENABLED,
};

mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => (viewer ? { user: { id: viewer } } : null),
}));
const { POST } = await import("./route");

function call(body: unknown, capability = true) {
  return POST(
    new Request("https://app.example/api/messages/search/global", {
      body: JSON.stringify(body),
      headers: {
        "Content-Type": "application/json",
        ...(capability ? { "X-Chat-Capability": "chat-lifecycle-v1" } : {}),
      },
      method: "POST",
    })
  );
}

beforeEach(async () => {
  process.env.MESSAGE_SEARCH_SERVER_ENABLED = "1";
  process.env.MESSAGE_SEARCH_GLOBAL_ENABLED = "1";
  process.env.MESSAGE_SEARCH_BACKFILL_ENABLED = "1";
  account = await users.create();
  viewer = account;
  conversationId = undefined;
});

afterEach(async () => {
  await redis.del(rateKey(account), manifestKey());
  if (conversationId) {
    await tables.MessageSearchCoverage.where({
      conversationId,
    }).deleteAndCount();
    await tables.MessageSearchDocuments.where({
      conversationId,
    }).deleteAndCount();
    await tables.MessageSearchTerms.where({ conversationId }).deleteAndCount();
    await tables.MessageConversations.where({
      id: conversationId,
    }).deleteAndCount();
  }
  await users.clean();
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
  if (flags.global === undefined) {
    delete process.env.MESSAGE_SEARCH_GLOBAL_ENABLED;
  } else {
    process.env.MESSAGE_SEARCH_GLOBAL_ENABLED = flags.global;
  }
  if (flags.server === undefined) {
    delete process.env.MESSAGE_SEARCH_SERVER_ENABLED;
  } else {
    process.env.MESSAGE_SEARCH_SERVER_ENABLED = flags.server;
  }
});

afterAll(async () => {
  redis.disconnect();
  await closePrisma();
});

async function indexedConversation(count: number, ciphertext?: string) {
  const peer = await users.create();
  const { id } = await tables.MessageConversations.create({
    changeSeq: count,
    pairKey: [account, peer].toSorted().join(":"),
  });
  conversationId = id;
  await tables.MessageConversationMembers.createAll([
    { conversationId: id, userId: account },
    { conversationId: id, userId: peer },
  ]);
  await tables.MessageConversationKeys.create({
    conversationId: id,
    encryptedKey: "global-search-wrap",
    iv: "wrap-iv",
    ownerUserId: account,
    version: 1,
  });
  const term = await tables.MessageSearchTerms.create({
    conversationId: id,
    documentFrequency: count,
    gramKeys: messageSearchGramKeys("needle"),
    normalized: "needle",
  });
  const now = Date.now();
  const messages = Array.from({ length: count }, (_, index) => ({
    ciphertext: ciphertext ?? `ciphertext-${index}`,
    conversationId: id,
    createdAt: toPrismaDateTime(new Date(now - index * 1000)),
    creationSequence: count - index,
    id: crypto.randomUUID(),
    iv: "message-iv",
    keyEpoch: 1,
    ratchetIndex: count - index,
    revision: 1,
    senderId: peer,
  }));
  await tables.Messages.createAll(messages);
  await tables.MessageSearchDocuments.createAll(
    messages.map((message) => ({
      conversationId: id,
      createdAt: message.createdAt,
      messageId: message.id,
      revision: 1,
      termIds: [term.id],
    }))
  );
  await seedVerifiedMessageEpochFixture(id);
  return { id, messageIds: messages.map((message) => message.id) };
}

test("requires an authenticated current-capability request", async () => {
  viewer = null;
  const guest = await call({ query: "needle" });
  expect(guest.status).toBe(401);
  viewer = account;
  const outdated = await call({ query: "needle" }, false);
  expect(outdated.status).toBe(426);
});

test("rejects short and malformed filters before opening a scope", async () => {
  const short = await call({ query: "x" });
  expect(short.status).toBe(400);
  const invalidFilter = await call({
    conversationType: "PRIVATE",
    query: "needle",
  });
  expect(invalidFilter.status).toBe(400);
  expect(await redis.exists(manifestKey())).toBe(0);
});

test("returns an empty page with honest coverage on an empty scope", async () => {
  const response = await call({ query: "needle" });
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  const body = (await response.json()) as {
    coverageComplete: boolean;
    hasMore: boolean;
    hits: unknown[];
  };
  expect(body.hits).toEqual([]);
  expect(body.hasMore).toBe(false);
});

test("pages stored hits and binds continuation to the query, filter, and existing Redis session", async () => {
  const { id, messageIds } = await indexedConversation(21);
  const response = await call({ conversationType: "DM", query: "needle" });
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  const {
    coverageComplete,
    coveragePaused,
    hasMore,
    hits,
    nextCursor,
    sessionToken,
  } = await response.json();
  expect(coverageComplete).toBe(false);
  expect(coveragePaused).toBe(false);
  expect(hasMore).toBe(true);
  expect(nextCursor).toBeString();
  expect(sessionToken).toBeString();
  expect(hits.map((hit: { id: string }) => hit.id)).toEqual(
    messageIds.slice(0, 20)
  );
  const coverage = await tables.MessageSearchCoverage.where({
    conversationId: id,
  }).first();
  expect(coverage).not.toBeNull();
  expect(await redis.hlen(manifestKey())).toBe(1);

  const continuation = await call({
    conversationType: "DM",
    cursor: nextCursor,
    query: "needle",
    sessionToken,
  });
  expect(continuation.status).toBe(200);
  expect(await continuation.json()).toMatchObject({
    hasMore: false,
    hits: [{ id: messageIds[20] }],
    nextCursor: null,
  });
  expect(await redis.hlen(manifestKey())).toBe(1);
  const [differentQuery, differentFilter] = await Promise.all([
    call({
      conversationType: "DM",
      query: "another needle",
      sessionToken,
    }),
    call({
      conversationType: "DEN",
      query: "needle",
      sessionToken,
    }),
  ]);
  expect(differentQuery.status).toBe(409);
  expect(differentFilter.status).toBe(409);
});

test("Redis bounds account search sessions and an evicted search can restart", async () => {
  const response = await call({ query: "needle" });
  const first = await response.json();
  await Bun.sleep(2);
  const responses = await Promise.all(
    Array.from({ length: 4 }, () => call({ query: "needle" }))
  );
  expect(responses.every((current) => current.status === 200)).toBe(true);
  expect(await redis.hlen(manifestKey())).toBe(4);
  const evicted = await call({
    query: "needle",
    sessionToken: first.sessionToken,
  });
  expect(evicted.status).toBe(409);
  const latest = await call({ query: "needle" });
  const current = await latest.json();
  const retained = await call({
    query: "needle",
    sessionToken: current.sessionToken,
  });
  expect(retained.status).toBe(200);
});

test("cancels an oversized streaming request before saving a scope", async () => {
  let cancelled = false;
  const body = new ReadableStream<Uint8Array>({
    cancel() {
      cancelled = true;
    },
    pull(controller) {
      controller.enqueue(new Uint8Array(17 * 1024));
    },
  });
  const response = await POST(
    new Request("https://app.example/api/messages/search/global", {
      body,
      headers: { "X-Chat-Capability": "chat-lifecycle-v1" },
      method: "POST",
    })
  );
  expect(response.status).toBe(413);
  expect(cancelled).toBe(true);
  expect(await redis.exists(manifestKey())).toBe(0);
});

test("rejects one stored hit that cannot fit inside the response byte budget", async () => {
  await indexedConversation(1, "x".repeat(1_100_000));
  const response = await call({ query: "needle" });
  expect(response.status).toBe(413);
  expect(await response.json()).toMatchObject({
    code: "GLOBAL_SEARCH_PAGE_TOO_LARGE",
  });
});

test("429s a saturated account from real Redis", async () => {
  for (let i = 0; i < 30; i += 1) {
    // oxlint-disable-next-line no-await-in-loop -- sequential fills keep the fixed-window count exact
    await consumeRateLimit({
      bucket,
      identifier: account,
      limit: 30,
      windowSeconds: 60,
    });
  }
  const response = await call({ query: "needle" });
  expect(response.status).toBe(429);
  expect(Number(response.headers.get("retry-after"))).toBeGreaterThan(0);
  expect(await redis.exists(manifestKey())).toBe(0);
});
