import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import {
  closePrisma,
  keys,
  prisma,
  redis,
  toPrismaDateTime,
  unreadMessageCache,
} from "@asm/db";
import { SQL } from "bun";

import { disposableUsers } from "@/lib/test-support/disposable-users";

const users = disposableUsers("Unread message count tests");
const tables = prisma.orm.public;
const conversations: string[] = [];
let viewer: string | null;
let reader: string;
let peer: string;

mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => (viewer ? { user: { id: viewer } } : null),
}));
const { GET } = await import("./route");

beforeEach(async () => {
  [reader, peer] = await Promise.all([users.create(), users.create()]);
  viewer = reader;
});
afterEach(async () => {
  await unreadMessageCache.reset(reader);
  if (conversations.length) {
    await tables.MessageConversations.where((candidate) =>
      candidate.id.in(conversations)
    ).deleteAndCount();
    conversations.length = 0;
  }
  await users.clean();
});
afterAll(async () => {
  redis.disconnect();
  await closePrisma();
});

const time = (month: number, day = 1) =>
  toPrismaDateTime(new Date(Date.UTC(2026, month - 1, day)));

type MemberInput = Parameters<
  typeof tables.MessageConversationMembers.create
>[0];
type MessageInput = Parameters<typeof tables.Messages.create>[0];

async function thread(
  settings: Partial<MemberInput> = {},
  type: "DM" | "DEN" = "DM"
) {
  const { id } = await tables.MessageConversations.create({ _type: type });
  conversations.push(id);
  await tables.MessageConversationMembers.createAll([
    {
      conversationId: id,
      createdAt: time(1),
      userId: reader,
      ...settings,
    },
    { conversationId: id, userId: peer },
  ]);
  return id;
}

function messages(conversationId: string, inputs: Partial<MessageInput>[]) {
  return tables.Messages.createAll(
    inputs.map((input, ratchetIndex) => ({
      ciphertext: "encrypted message",
      conversationId,
      createdAt: time(1, 20),
      id: crypto.randomUUID(),
      iv: "iv",
      ratchetIndex,
      senderId: peer,
      ...input,
    }))
  );
}

async function expectCount(unreadCount: number) {
  const response = await GET();
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ unreadCount });
}

test("requires authentication and leaves the Redis key absent for an empty inbox", async () => {
  viewer = null;
  const guest = await GET();
  expect(guest.status).toBe(401);
  viewer = reader;
  await expectCount(0);
  expect(await unreadMessageCache.get(reader)).toBeNull();
});

test("serves the cached count before consulting PostgreSQL", async () => {
  await unreadMessageCache.increment(reader, 9);
  await expectCount(9);
  await unreadMessageCache.reset(reader);
  await expectCount(0);
});

test("seeds Redis from ready counters and grouped fallback with per-thread watermarks", async () => {
  const [ready, neverRead, timestampRead, sequenceRead, muted, left] =
    await Promise.all([
      thread({ unreadCount: 4 }),
      thread(),
      thread({ lastReadAt: time(1, 15) }),
      thread({ lastReadAt: time(1, 15), lastReadSequence: 10 }),
      thread({ mutedAt: time(1), unreadCount: 8 }),
      thread({ leftAt: time(1, 22), unreadCount: 12 }, "DEN"),
    ]);
  await Promise.all([
    messages(ready, [{}]),
    messages(neverRead, [
      { createdAt: time(1, 2) },
      { deletedAt: time(1, 21) },
    ]),
    messages(timestampRead, [
      { createdAt: time(1, 2) },
      {},
      { senderId: reader },
      {},
    ]).then((rows) =>
      tables.MessageHiddens.create({ messageId: rows[3].id, userId: reader })
    ),
    messages(sequenceRead, [
      { createdAt: time(1, 2), creationSequence: 11 },
      { creationSequence: 10 },
      { creationSequence: 0 },
    ]),
    messages(muted, [{}]),
    messages(left, [{}]),
  ]);
  await expectCount(8);
  expect(await unreadMessageCache.get(reader)).toBe(8);
});

test("skips message scans for ready and muted memberships and returns a retryable error for a failed fallback", async () => {
  await Promise.all([thread({ unreadCount: 3 }), thread({ mutedAt: time(1) })]);
  await using sql = new SQL(keys.DATABASE_URL);
  await sql`ALTER TABLE messages RENAME TO messages_unavailable_for_badge`;
  try {
    await expectCount(3);
    await unreadMessageCache.reset(reader);
    await thread();
    const response = await GET();
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({
      error: "Unread message count is temporarily unavailable",
    });
    expect(await unreadMessageCache.get(reader)).toBeNull();
  } finally {
    await sql`ALTER TABLE messages_unavailable_for_badge RENAME TO messages`;
  }
  await expectCount(3);
});

test("keeps database reads flat and groups unread counts as a hundred memberships accrue", async () => {
  await using sql = new SQL(keys.DATABASE_URL);
  const reads = async () => {
    const [row] = await sql<
      { grouped: number; messages: number; total: number }[]
    >`
      SELECT
        COALESCE(SUM(calls) FILTER (WHERE query LIKE '%"messages"%'), 0)::int AS messages,
        COALESCE(SUM(calls) FILTER (
          WHERE query LIKE '%"messages"%' AND query ILIKE '%GROUP BY%'
        ), 0)::int AS grouped,
        COALESCE(SUM(calls), 0)::int AS total
      FROM pg_stat_statements
      WHERE dbid = (SELECT oid FROM pg_database WHERE datname = current_database())
        AND query ILIKE 'SELECT %'
        AND query NOT LIKE '%pg_stat_statements%'
    `;
    return row;
  };
  const first = await thread();
  await messages(first, [{}, {}]);
  const baseline = await reads();
  await expectCount(2);
  const small = await reads();
  expect(small.messages - baseline.messages).toBe(1);
  expect(small.grouped - baseline.grouped).toBe(1);
  await unreadMessageCache.reset(reader);

  const ids = Array.from({ length: 99 }, () => crypto.randomUUID());
  await tables.MessageConversations.createAll(ids.map((id) => ({ id })));
  conversations.push(...ids);
  await tables.MessageConversationMembers.createAll(
    ids.map((conversationId) => ({ conversationId, userId: reader }))
  );
  await tables.Messages.createAll(
    ids.map((conversationId) => ({
      ciphertext: "encrypted message",
      conversationId,
      id: crypto.randomUUID(),
      iv: "iv",
      senderId: peer,
    }))
  );
  await messages(ids[0], [{ ratchetIndex: 1 }]);
  const largeBaseline = await reads();
  await expectCount(102);
  const large = await reads();
  expect(large.messages - largeBaseline.messages).toBe(1);
  expect(large.grouped - largeBaseline.grouped).toBe(1);
  expect(large.total - largeBaseline.total).toBe(small.total - baseline.total);
  expect(await unreadMessageCache.get(reader)).toBe(102);
});

test("a block in either direction hides only the DM and never the den", async () => {
  const [dm, den] = await Promise.all([thread(), thread({}, "DEN")]);
  await Promise.all([messages(dm, [{}]), messages(den, [{}, {}, {}])]);
  await expectCount(4);
  await unreadMessageCache.reset(reader);

  const outgoing = { blockedId: peer, blockerId: reader };
  await tables.Blocks.create(outgoing);
  await expectCount(3);
  await unreadMessageCache.reset(reader);

  await tables.Blocks.where(outgoing).deleteAndCount();
  await tables.Blocks.create({ blockedId: reader, blockerId: peer });
  const newcomer = await users.create();
  await tables.MessageConversationMembers.create({
    conversationId: den,
    userId: newcomer,
  });
  await expectCount(3);
});

test("den unread fallback counts within the reader's stints and excludes the gap", async () => {
  const [rejoined, uninterrupted] = await Promise.all([
    thread({}, "DEN"),
    thread({ createdAt: time(3) }, "DEN"),
  ]);
  await Promise.all([
    tables.MessageConversationMembershipEvents.createAll([
      {
        action: "JOINED",
        actorId: reader,
        conversationId: rejoined,
        createdAt: time(1),
      },
      {
        action: "LEFT",
        actorId: reader,
        conversationId: rejoined,
        createdAt: time(2),
      },
      {
        action: "JOINED",
        actorId: reader,
        conversationId: rejoined,
        createdAt: time(3),
      },
    ]),
    messages(rejoined, [
      { createdAt: time(1, 10) },
      { createdAt: time(2, 10) },
      { createdAt: time(3, 10) },
    ]),
    messages(uninterrupted, [
      { createdAt: time(1, 3) },
      { createdAt: time(3, 10) },
    ]),
  ]);
  await expectCount(3);
});
