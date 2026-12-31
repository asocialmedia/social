import {
  afterAll,
  afterEach,
  beforeEach,
  expect,
  mock,
  setSystemTime,
  test,
} from "bun:test";

import {
  closePrisma,
  consumeRateLimit,
  fromPrismaDateTime,
  prisma,
  redis,
  toPrismaDateTime,
} from "@asm/db";

import {
  clearSearchIndex,
  seedSearchIndex,
} from "@/lib/messages/test-support/search-index-fixture";
import { disposableUsers } from "@/lib/test-support/disposable-users";

// Service-backed coverage for GET shared references.
// Verify cursor scope, membership windows, coverage, and Redis budgets.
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
const rateKey = (id: string, now = Date.now()) => {
  const window = Math.floor(now / 1000 / 60);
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
const { GET } = await import("./route");

const messageIds = (items: { messageId: string }[]) =>
  items.map(({ messageId }) => messageId);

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
  // Keep the real Redis writes and the request in the same fixed window,
  // even if the runner crosses a minute boundary during the fill.
  const start = Math.floor(Date.now() / 60_000) * 60_000;
  setSystemTime(new Date(start + 59_999));
  const key = rateKey(id);
  try {
    for (let i = 0; i < 120; i += 1) {
      // oxlint-disable-next-line no-await-in-loop -- fill the account budget in order
      await consumeRateLimit({
        bucket,
        identifier: id,
        limit: 120,
        windowSeconds: 60,
      });
    }
    const response = await call();
    expect(response.status).toBe(429);
    expect(response.headers.get("Retry-After")).toBe("1");
    setSystemTime(new Date(start + 60_000));
    const next = await call();
    expect(next.status).toBe(200);
  } finally {
    setSystemTime();
    await redis.del(key, rateKey(id, start + 60_000));
  }
});

async function seedReferences(count: number) {
  const sender = await users.create();
  const messages = await seedSearchIndex(
    conversationId,
    viewer as string,
    sender,
    count
  );
  await tables.MessageSearchReferences.createAll(
    messages.map(({ id, createdAt }) => ({
      conversationId,
      createdAt,
      kind: "media",
      mediaKind: "image",
      messageId: id,
      ordinal: 0,
      revision: 1,
    }))
  );
  return { messages, sender };
}

test("pages stored references and binds the cursor to the account and roster", async () => {
  const account = viewer as string;
  const { messages, sender } = await seedReferences(3);
  const firstResponse = await call();
  expect(firstResponse.status).toBe(200);
  const { items, nextCursor, snapshotSequence, coverageComplete } =
    await firstResponse.json();
  expect(coverageComplete).toBe(true);
  expect(items).toMatchObject([
    { mediaKind: "image", messageId: messages[0]?.id },
  ]);
  expect(nextCursor).toBeString();

  const firstMessage = messages.at(0);
  if (!firstMessage) {
    throw new Error("Missing first message");
  }
  const newMessage = await tables.Messages.create({
    ciphertext: "late insert",
    conversationId,
    createdAt: toPrismaDateTime(
      new Date(fromPrismaDateTime(firstMessage.createdAt).getTime() - 500)
    ),
    creationSequence: 4,
    iv: "message-iv",
    keyEpoch: 1,
    ratchetIndex: 4,
    revision: 1,
    senderId: sender,
  });
  await tables.MessageSearchReferences.create({
    conversationId,
    createdAt: newMessage.createdAt,
    kind: "media",
    mediaKind: "image",
    messageId: newMessage.id,
    ordinal: 0,
    revision: 1,
  });
  await tables.MessageConversations.where({ id: conversationId }).updateFirst({
    changeSeq: 4,
  });
  const following = await call(
    `?kind=media&limit=1&cursor=${encodeURIComponent(nextCursor)}`
  );
  expect(following.status).toBe(200);
  expect(await following.json()).toMatchObject({
    items: [{ messageId: messages[1]?.id }],
    snapshotSequence,
  });
  viewer = sender;
  const other = await call(
    `?kind=media&limit=1&cursor=${encodeURIComponent(nextCursor)}`
  );
  expect(other.status).toBe(400);
  viewer = account;
  await tables.MessageConversations.where({ id: conversationId }).updateFirst({
    membershipSeq: 1,
  });
  const stale = await call(
    `?kind=media&limit=1&cursor=${encodeURIComponent(nextCursor)}`
  );
  expect(stale.status).toBe(400);
});

test("shared coverage distinguishes a completed backfill from readable references", async () => {
  const account = viewer as string;
  await seedSearchIndex(conversationId, account, await users.create(), 1);
  await tables.MessageSearchCoverage.where({ conversationId }).updateFirst({
    hasUnreadableMessages: true,
  });
  const response = await call();
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    coverageComplete: false,
    coverageSettled: true,
  });
  await tables.MessageSearchCoverage.where({ conversationId }).updateFirst({
    hasUnreadableMessages: false,
    unrecoverableEpochs: 1,
  });
  const missingKey = await call();
  expect(await missingKey.json()).toMatchObject({
    coverageComplete: false,
    coverageSettled: true,
  });
  process.env.MESSAGE_SEARCH_BACKFILL_ENABLED = "0";
  await tables.MessageSearchCoverage.where({ conversationId }).updateFirst({
    backfillCompletedAt: null,
  });
  const paused = await call();
  expect(await paused.json()).toMatchObject({
    coverageComplete: false,
    coveragePaused: true,
    coverageSettled: false,
  });
});

test("an unverified persisted viewer epoch keeps reference coverage pending", async () => {
  await seedReferences(1);
  await tables.MessageSearchEpochReadability.where({
    conversationId,
    userId: viewer as string,
  }).deleteAndCount();
  const response = await call();
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    coverageComplete: false,
    coverageSettled: false,
    items: [],
  });
});

test("finds a stored window around an anchor and continues in both directions", async () => {
  const { messages } = await seedReferences(9);
  const anchor = messages.at(4);
  if (!anchor) {
    throw new Error("Missing shared reference anchor");
  }
  const query = new URLSearchParams({
    aroundCreatedAt: fromPrismaDateTime(anchor.createdAt).toISOString(),
    aroundMessageId: anchor.id,
    aroundOrdinal: "0",
    kind: "media",
    limit: "4",
  });
  const response = await call(`?${query}`);
  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body.window.hasNewer).toBe(true);
  expect(body.window.hasOlder).toBe(true);
  expect(body.window.newerCursor).toBeString();
  expect(body.window.olderCursor).toBeString();
  expect(messageIds(body.items)).toEqual([
    messages[2]?.id,
    messages[3]?.id,
    messages[5]?.id,
  ]);
  const [newer, older] = await Promise.all([
    call(
      `?kind=media&limit=4&cursor=${encodeURIComponent(body.window.newerCursor)}`
    ),
    call(
      `?kind=media&limit=4&cursor=${encodeURIComponent(body.window.olderCursor)}`
    ),
  ]);
  expect(newer.status).toBe(200);
  expect(older.status).toBe(200);
  const newerBody = await newer.json();
  const olderBody = await older.json();
  expect(messageIds(newerBody.items)).toEqual(
    messages.slice(0, 2).map(({ id }) => id)
  );
  expect(messageIds(olderBody.items)).toEqual(
    messages.slice(6).map(({ id }) => id)
  );
});

test("a departed Den member receives only references recorded inside their membership window", async () => {
  await tables.MessageConversations.where({ id: conversationId }).updateFirst({
    _type: "DEN",
    pairKey: null,
  });
  const { messages } = await seedReferences(3);
  const visible = messages.at(1);
  if (!visible) {
    throw new Error("Missing in-window reference");
  }
  const timestamp = fromPrismaDateTime(visible.createdAt).getTime();
  await tables.MessageConversationMembers.where({
    conversationId,
    userId: viewer as string,
  }).updateFirst({
    createdAt: toPrismaDateTime(new Date(timestamp - 500)),
    leftAt: toPrismaDateTime(new Date(timestamp + 500)),
  });
  const response = await call("?kind=media&limit=10");
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    items: [{ messageId: visible.id }],
  });
});
