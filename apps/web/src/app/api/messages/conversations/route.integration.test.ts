import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import { closePrisma, consumeRateLimitSliding, prisma, redis } from "@asm/db";

import {
  DEN_CREATE_RATE_LIMIT,
  DEN_DM_CREATE_RATE_LIMIT,
} from "@/lib/messages/den-rate-limit";
import { disposableUsers } from "@/lib/test-support/disposable-users";

// Service-backed coverage for POST/GET /api/messages/conversations.
// Unit keeps the mapper, redaction, stint-window, and unread-branch contracts
// against doubles. This file proves DM creation and the inbox list against
// stored users, follows, identities, blocks, and messages, with unique Redis
// identities so the shared run cannot exhaust another quota.
if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error(
    "Run conversations integration tests with bun run test --integration."
  );
}

const users = disposableUsers("Conversations route tests");
const tables = prisma.orm.public;
let viewer: string | null;
let peer: string;
const dmBudget = (id: string) =>
  `ratelimit:${DEN_DM_CREATE_RATE_LIMIT.bucket}:${id}:sliding`;
const createBudget = (id: string) =>
  `ratelimit:${DEN_CREATE_RATE_LIMIT.bucket}:${id}:sliding`;

mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => (viewer ? { user: { id: viewer } } : null),
}));
const { GET, POST } = await import("./route");

function identity(userId: string) {
  return tables.MessageIdentities.create({
    encryptedPrivateKey: "encrypted",
    kdfIterations: 600_000,
    publicKey: `public-key:${userId}`,
    salt: "salt",
    userId,
  });
}

beforeEach(async () => {
  viewer = await users.create();
  peer = await users.create();
  await Promise.all([identity(viewer), identity(peer)]);
  await tables.Follows.create({ followerId: viewer, followingId: peer });
});

afterEach(async () => {
  if (viewer) {
    await redis.del(dmBudget(viewer), createBudget(viewer));
  }
  if (peer) {
    await redis.del(dmBudget(peer), createBudget(peer));
  }
  // Remove any conversations this viewer or peer belongs to.
  const memberships = await tables.MessageConversationMembers.where((row) =>
    row.userId.in([viewer as string, peer])
  ).all();
  const ids = [...new Set(memberships.map((m) => m.conversationId))];
  for (const id of ids) {
    // oxlint-disable-next-line no-await-in-loop -- cleanup is sequential by design
    await tables.MessageConversations.where({ id }).deleteAndCount();
  }
  await tables.Follows.where((row) =>
    row.followerId.in([viewer as string, peer])
  ).deleteAndCount();
  await users.clean();
  viewer = null;
});

afterAll(async () => {
  redis.disconnect();
  await closePrisma();
});

function postDm(recipientId: string) {
  return POST(
    new Request("http://localhost:3000/api/messages/conversations", {
      body: JSON.stringify({ recipientId }),
      headers: { "Content-Type": "application/json" },
      method: "POST",
    })
  );
}

test("requires auth and validates the recipient", async () => {
  viewer = null;
  const guest = await postDm(peer);
  expect(guest.status).toBe(401);
  viewer = await users.create();
  await identity(viewer);
  const forbidden = await postDm(peer);
  expect(forbidden.status).toBe(403);
});

test("creates a DM when none exists and reports the roster counter", async () => {
  const response = await postDm(peer);
  expect(response.status).toBe(201);
  const body = (await response.json()) as {
    conversation: { id: string; membershipSeq: number; pairKey?: string };
    isNew: boolean;
  };
  expect(body.isNew).toBe(true);
  expect(body.conversation.membershipSeq).toBeGreaterThanOrEqual(0);
  const stored = await tables.MessageConversations.where({
    id: body.conversation.id,
  }).first();
  expect(stored?.pairKey).toBe([viewer as string, peer].toSorted().join(":"));
  expect(await redis.zcard(dmBudget(viewer as string))).toBe(1);
});

test("returns the existing DM on create-or-find", async () => {
  const first = await postDm(peer);
  expect(first.status).toBe(201);
  const second = await postDm(peer);
  expect(second.status).toBe(200);
  const firstBody = (await first.json()) as { conversation: { id: string } };
  const secondBody = (await second.json()) as { conversation: { id: string } };
  expect(secondBody.conversation.id).toBe(firstBody.conversation.id);
});

test("429s a saturated DM budget before touching the recipient", async () => {
  const attempts = await Promise.all(
    Array.from({ length: DEN_DM_CREATE_RATE_LIMIT.limit }, () =>
      consumeRateLimitSliding({
        ...DEN_DM_CREATE_RATE_LIMIT,
        identifier: viewer as string,
      })
    )
  );
  expect(attempts.every(({ allowed }) => allowed)).toBe(true);
  const denied = await postDm(peer);
  expect(denied.status).toBe(429);
  expect(Number(denied.headers.get("retry-after"))).toBeGreaterThan(0);
});

test("a den create does not spend the DM budget", () => {
  expect(DEN_CREATE_RATE_LIMIT.bucket).not.toBe(
    DEN_DM_CREATE_RATE_LIMIT.bucket
  );
});

test("lists only visible threads and hides a blocked DM", async () => {
  const createdResponse = await postDm(peer);
  const created = (await createdResponse.json()) as {
    conversation: { id: string };
  };
  await tables.Messages.create({
    ciphertext: "hello",
    conversationId: created.conversation.id,
    iv: "iv",
    ratchetIndex: 0,
    senderId: peer,
  });
  const listed = await GET(
    new Request("http://localhost:3000/api/messages/conversations")
  );
  expect(listed.status).toBe(200);
  const body = (await listed.json()) as {
    items: { conversation: { id: string } }[];
  };
  expect(body.items.map((item) => item.conversation.id)).toContain(
    created.conversation.id
  );
  await tables.Blocks.create({ blockedId: peer, blockerId: viewer as string });
  const hiddenResponse = await GET(
    new Request("http://localhost:3000/api/messages/conversations")
  );
  const hidden = (await hiddenResponse.json()) as { items: unknown[] };
  expect(hidden.items).toEqual([]);
});

test("an empty DM stays out of the inbox while a stored den is listed with its invite redacted", async () => {
  const account = viewer as string;
  const direct = await postDm(peer);
  expect(direct.status).toBe(201);
  const created = await direct.json();
  const den = await tables.MessageConversations.create({
    _type: "DEN",
    inviteCode: crypto.randomUUID(),
    membershipSeq: 4,
    name: "Inbox fixture",
    ownerId: peer,
  });
  await tables.MessageConversationMembers.createAll([
    { conversationId: den.id, role: "MEMBER", userId: account },
    { conversationId: den.id, role: "OWNER", userId: peer },
  ]);
  const read = () =>
    GET(new Request("http://localhost/api/messages/conversations"));
  const listed = await read();
  const { items } = await listed.json();
  expect(items).toHaveLength(1);
  expect(items[0].conversation).toMatchObject({ id: den.id, membershipSeq: 4 });
  expect(items[0].conversation.inviteCode ?? null).toBeNull();

  await tables.Messages.create({
    ciphertext: "visible now",
    conversationId: created.conversation.id,
    iv: "iv",
    ratchetIndex: 0,
    senderId: peer,
  });
  viewer = peer;
  const ownerView = await read();
  const { items: ownerItems } = await ownerView.json();
  expect(
    ownerItems.map(
      (item: { conversation: { id: string } }) => item.conversation.id
    )
  ).toContain(created.conversation.id);
  expect(
    ownerItems.find(
      (item: { conversation: { id: string } }) =>
        item.conversation.id === den.id
    )?.conversation.inviteCode
  ).toBe(den.inviteCode);
});
