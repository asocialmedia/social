import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import { closePrisma, commitMessageHides, keys, prisma, redis } from "@asm/db";
import { SQL } from "bun";

import {
  createMessageChangeCursor,
  readMessageChangeCursor,
} from "@/lib/messages/change-cursor";
import { disposableUsers } from "@/lib/test-support/disposable-users";

const users = disposableUsers("Conversation change tests");
const tables = prisma.orm.public;
let viewer: string | null;
let member: string;
let peer: string;
let conversation: string;
const membershipSequence = 4;
const recoveryGeneration = 2;
const secret = keys.VIEWER_HASH_SECRET;

mock.module("@/lib/auth/session", () => ({
  getSessionCheckFromApi: () => ({
    result: viewer ? { user: { id: viewer } } : null,
  }),
}));
const { GET } = await import("./route");

beforeEach(async () => {
  [member, peer] = await Promise.all([users.create(), users.create()]);
  viewer = member;
  ({ id: conversation } = await tables.MessageConversations.create({
    changeSeq: 150,
    membershipSeq: membershipSequence,
  }));
  await Promise.all([
    tables.MessageConversationMembers.createAll(
      [member, peer].map((userId) => ({ conversationId: conversation, userId }))
    ),
    tables.MessageSearchAccountState.create({
      recoveryGeneration,
      userId: member,
    }),
  ]);
});
afterEach(async () => {
  await Promise.all([
    tables.MessageConversationChanges.where({
      conversationId: conversation,
    }).deleteAndCount(),
    tables.MessageSearchAccountState.where({ userId: member }).deleteAndCount(),
  ]);
  await tables.MessageConversations.where({
    id: conversation,
  }).deleteAndCount();
  const window = Math.floor(Date.now() / 60_000);
  await redis.del(
    ...[member, peer, viewer ?? member].flatMap((userId) =>
      [window - 1, window].map(
        (value) => `ratelimit:message-changes:${userId}:${value}`
      )
    )
  );
  await users.clean();
});
afterAll(async () => {
  redis.disconnect();
  await closePrisma();
});

const scope = () => ({
  conversationId: conversation,
  membershipSequence,
  recoveryGeneration,
  userId: member,
});
const cursor = (afterSequence = 0, snapshotSequence = 150) =>
  createMessageChangeCursor(
    { ...scope(), afterSequence, snapshotSequence },
    secret
  );

const call = (token?: string) => {
  const url = new URL(
    "http://localhost/api/messages/conversations/convo/changes"
  );
  if (token !== undefined) {
    url.searchParams.set("cursor", token);
  }
  return GET(new Request(url), {
    params: Promise.resolve({ id: conversation }),
  });
};

function createMessage(revision = 2, ratchetIndex = 0) {
  return tables.Messages.create({
    ciphertext: "private ciphertext",
    conversationId: conversation,
    id: crypto.randomUUID(),
    iv: "iv",
    ratchetIndex,
    revision,
    senderId: peer,
  });
}

test("requires an authenticated conversation member", async () => {
  viewer = null;
  const guest = await call();
  expect(guest.status).toBe(401);
  viewer = await users.create();
  const outsider = await call();
  expect(outsider.status).toBe(404);
});

test("seeds new devices at the durable sequence without replaying the archive", async () => {
  const message = await createMessage();
  await commitMessageHides({
    conversationId: conversation,
    messageIds: [message.id],
    userId: member,
  });
  const response = await call();
  const { changes, nextCursor, resetRequired, snapshotSequence } =
    await response.json();
  expect({ changes, resetRequired, snapshotSequence }).toEqual({
    changes: [],
    resetRequired: true,
    snapshotSequence: 151,
  });
  expect(readMessageChangeCursor(nextCursor, scope(), secret)).toMatchObject({
    cursor: { afterSequence: 151, snapshotSequence: 151 },
    status: "valid",
  });
});

test("returns revision-aware private change metadata without message content", async () => {
  const message = await createMessage(1);
  const hidden = await commitMessageHides({
    conversationId: conversation,
    messageIds: [message.id],
    userId: member,
  });
  expect(hidden.status).toBe("committed");
  await tables.Messages.where({ id: message.id }).updateFirst({ revision: 2 });
  const response = await call(cursor(150, 150));
  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body.changes).toEqual([
    {
      globallyDeleted: false,
      hiddenForViewer: true,
      id: expect.any(String),
      kind: "message.hidden",
      messageId: message.id,
      revision: 1,
      sequence: 151,
      sourceAvailable: true,
      sourceRevision: 2,
    },
  ]);
  expect(JSON.stringify(body)).not.toContain("audienceUserIds");
  expect(JSON.stringify(body)).not.toContain("ciphertext");
});

test("pins pagination to the same snapshot while newer changes are committed", async () => {
  const message = await createMessage();
  await tables.MessageConversationChanges.createAll(
    Array.from({ length: 101 }, (_, index) => ({
      audienceUserIds: [member],
      conversationId: conversation,
      kind: "message.edited",
      messageId: message.id,
      revision: 2,
      sequence: index + 1,
    }))
  );
  const firstPage = await call(cursor());
  const first = await firstPage.json();
  expect(first.changes).toHaveLength(100);
  expect(
    readMessageChangeCursor(first.nextCursor, scope(), secret)
  ).toMatchObject({
    cursor: { afterSequence: 100, snapshotSequence: 150 },
    status: "valid",
  });
  const newer = await createMessage(2, 1);
  await commitMessageHides({
    conversationId: conversation,
    messageIds: [newer.id],
    userId: member,
  });
  const secondPage = await call(first.nextCursor);
  const second = await secondPage.json();
  expect(second.changes).toEqual([expect.objectContaining({ sequence: 101 })]);
  expect(second.snapshotSequence).toBe(150);
  const thirdPage = await call(second.nextCursor);
  const third = await thirdPage.json();
  expect(third.changes).toEqual([
    expect.objectContaining({ messageId: newer.id, sequence: 151 }),
  ]);
});

test("requests a cache reset when the stored permission scope changes", async () => {
  const stale = cursor(20, 30);
  await tables.MessageConversations.where({ id: conversation }).updateFirst({
    membershipSeq: membershipSequence + 1,
  });
  const response = await call(stale);
  expect(await response.json()).toMatchObject({
    changes: [],
    resetRequired: true,
    snapshotSequence: 150,
  });
});

test("returns a retryable failure when PostgreSQL cannot read the durable log", async () => {
  await using sql = new SQL(keys.DATABASE_URL);
  await sql`ALTER TABLE message_conversation_changes RENAME TO message_conversation_changes_unavailable`;
  try {
    const unavailable = await call(cursor());
    expect(unavailable.status).toBe(503);
  } finally {
    await sql`ALTER TABLE message_conversation_changes_unavailable RENAME TO message_conversation_changes`;
  }
  const recovered = await call(cursor());
  expect(recovered.status).toBe(200);
});
