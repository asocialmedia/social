import {
  afterAll,
  afterEach,
  beforeEach,
  expect,
  mock,
  spyOn,
  test,
} from "bun:test";

import * as databaseExports from "@asm/db";
import {
  closePrisma,
  closeQueueConnections,
  getQueue,
  MESSAGE_SEARCH_LIVE_QUEUE,
  messageChannel,
  parseMessageEvent,
  consumeRateLimitSliding,
  prisma,
  redis,
  toPrismaDateTime,
} from "@asm/db";

import {
  DEN_MESSAGE_DELETE_RATE_LIMIT,
  DEN_MESSAGE_EDIT_RATE_LIMIT,
} from "@/lib/messages/den-rate-limit";
import { disposableUsers } from "@/lib/test-support/disposable-users";

// Service-backed coverage for PATCH/DELETE message mutations.
// Use actual message rows, Pub/Sub and BullMQ to verify mutations and races.
if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error(
    "Run message mutation integration tests with bun run test --integration."
  );
}

const users = disposableUsers("Message mutation tests");
const tables = prisma.orm.public;
const editRule = DEN_MESSAGE_EDIT_RATE_LIMIT;
const deleteRule = DEN_MESSAGE_DELETE_RATE_LIMIT;
let viewer: string | null;
let peer: string;
let conversationId: string;
let messageId: string;
const editKey = (id: string) => `ratelimit:${editRule.bucket}:${id}:sliding`;
const deleteKey = (id: string) =>
  `ratelimit:${deleteRule.bucket}:${id}:sliding`;

mock.module("@/lib/auth/session", () => ({
  getSessionCheckFromApi: () => ({
    result: viewer ? { user: { id: viewer } } : null,
  }),
}));
const { DELETE, PATCH } = await import("./route");

function patch(body: unknown, id = messageId) {
  return PATCH(
    new Request(`http://localhost:3000/api/messages/messages/${id}`, {
      body: JSON.stringify(body),
      headers: { "Content-Type": "application/json" },
      method: "PATCH",
    }),
    { params: Promise.resolve({ id }) }
  );
}

function remove(id = messageId) {
  return DELETE(
    new Request(`http://localhost:3000/api/messages/messages/${id}`, {
      method: "DELETE",
    }),
    { params: Promise.resolve({ id }) }
  );
}

beforeEach(async () => {
  [viewer, peer] = await Promise.all([users.create(), users.create()]);
  ({ id: conversationId } = await tables.MessageConversations.create({}));
  await tables.MessageConversationMembers.createAll([
    { conversationId, userId: viewer as string },
    { conversationId, userId: peer },
  ]);
  ({ id: messageId } = await tables.Messages.create({
    ciphertext: "original",
    conversationId,
    iv: "iv",
    ratchetIndex: 0,
    revision: 1,
    senderId: viewer as string,
  }));
});

afterEach(async () => {
  if (viewer) {
    await redis.del(editKey(viewer), deleteKey(viewer));
  }
  const outbox = await tables.MessageSearchOutbox.where({
    conversationId,
  }).all();
  await Promise.all(
    outbox.map(({ id }) =>
      getQueue(MESSAGE_SEARCH_LIVE_QUEUE).remove(`dm-search-${id}`)
    )
  );
  await tables.MessageSearchOutbox.where({ conversationId }).deleteAndCount();
  await tables.MessageConversations.where({
    id: conversationId,
  }).deleteAndCount();
  await users.clean();
});

afterAll(async () => {
  await closeQueueConnections();
  redis.disconnect();
  await closePrisma();
});

test("requires auth and refuses another sender", async () => {
  viewer = null;
  const guest = await patch({ ciphertext: "c", iv: "i" });
  expect(guest.status).toBe(401);
  viewer = peer;
  const otherEdit = await patch({ ciphertext: "c", iv: "i" });
  expect(otherEdit.status).toBe(403);
  viewer = peer;
  const otherDelete = await remove();
  expect(otherDelete.status).toBe(403);
});

async function captureMessageEvent(run: () => Promise<Response>) {
  const subscriber = redis.duplicate();
  const event = Promise.withResolvers<string>();
  subscriber.once("message", (_channel, payload: string) =>
    event.resolve(payload)
  );
  try {
    await subscriber.subscribe(messageChannel(conversationId));
    const response = await run();
    const payload = await Promise.race([
      event.promise,
      Bun.sleep(1500).then(() => ""),
    ]);
    return { published: parseMessageEvent(payload), response };
  } finally {
    subscriber.disconnect();
  }
}

test("rewrites ciphertext without moving the inbox and publishes the edit", async () => {
  const original = await tables.MessageConversations.where({
    id: conversationId,
  }).first();
  const { response, published } = await captureMessageEvent(() =>
    patch({ ciphertext: "new-cipher", iv: "new-iv" })
  );
  expect(response.status).toBe(200);
  expect(await tables.Messages.where({ id: messageId }).first()).toMatchObject({
    ciphertext: "new-cipher",
    iv: "new-iv",
    ratchetIndex: 0,
    revision: 2,
  });
  expect(published).toMatchObject({
    conversationId,
    kind: "message.edited",
    message: { id: messageId, revision: 2 },
  });
  const current = await tables.MessageConversations.where({
    id: conversationId,
  }).first();
  expect(current?.updatedAt.toString()).toBe(original?.updatedAt.toString());
  expect(await redis.zcard(editKey(viewer as string))).toBe(1);
});

test("soft-deletes the sender's message and broadcasts its revision", async () => {
  const { response, published } = await captureMessageEvent(() => remove());
  expect(response.status).toBe(200);
  const stored = await tables.Messages.where({ id: messageId }).first();
  expect(stored?.deletedAt).not.toBeNull();
  expect(published).toMatchObject({
    conversationId,
    kind: "message.deleted",
    message: { id: messageId, revision: 2 },
  });
  expect(await redis.zcard(deleteKey(viewer as string))).toBe(1);
  expect(await redis.zcard(editKey(viewer as string))).toBe(0);
});

test("refuses a blocked DM edit but admits a den edit over a block", async () => {
  await tables.Blocks.create({ blockedId: peer, blockerId: viewer as string });
  const blocked = await patch({ ciphertext: "c", iv: "i" });
  expect(blocked.status).toBe(403);
  await tables.Blocks.where({
    blockedId: peer,
    blockerId: viewer as string,
  }).deleteAndCount();
  await tables.MessageConversations.where({ id: conversationId }).updateFirst({
    _type: "DEN",
    ownerId: viewer as string,
  });
  await tables.Blocks.create({ blockedId: peer, blockerId: viewer as string });
  try {
    const allowed = await patch({ ciphertext: "c", iv: "i" });
    expect(allowed.status).toBe(200);
  } finally {
    await tables.Blocks.where({
      blockedId: peer,
      blockerId: viewer as string,
    }).deleteAndCount();
  }
});

test("429s a saturated edit budget before reading the row", async () => {
  const seeded = await Promise.all(
    Array.from({ length: editRule.limit }, () =>
      consumeRateLimitSliding({ ...editRule, identifier: viewer as string })
    )
  );
  expect(seeded.every(({ allowed }) => allowed)).toBe(true);
  const denied = await patch({ ciphertext: "c", iv: "i" });
  expect(denied.status).toBe(429);
});

test("429s a saturated delete budget and spends a separate bucket from edits", async () => {
  const seeded = await Promise.all(
    Array.from({ length: deleteRule.limit }, () =>
      consumeRateLimitSliding({ ...deleteRule, identifier: viewer as string })
    )
  );
  expect(seeded.every(({ allowed }) => allowed)).toBe(true);
  const denied = await remove();
  expect(denied.status).toBe(429);
  expect(editRule.bucket).not.toBe(deleteRule.bucket);
});

test("invalid, oversized, expired and deleted edits keep the original ciphertext", async () => {
  const missing = await patch(
    { ciphertext: "c", iv: "iv" },
    crypto.randomUUID()
  );
  expect(missing.status).toBe(404);
  const invalid = await patch({ ciphertext: "", iv: "iv" });
  expect(invalid.status).toBe(400);
  const oversized = await patch({
    ciphertext: "x".repeat(2_000_000),
    iv: "iv",
  });
  expect(oversized.status).toBe(413);
  await tables.Messages.where({ id: messageId }).updateFirst({
    createdAt: toPrismaDateTime(new Date(0)),
  });
  const expired = await patch({ ciphertext: "c", iv: "iv" });
  expect(expired.status).toBe(409);
  await tables.Messages.where({ id: messageId }).updateFirst({
    createdAt: toPrismaDateTime(new Date()),
    deletedAt: toPrismaDateTime(new Date()),
  });
  const deleted = await patch({ ciphertext: "c", iv: "iv" });
  expect(deleted.status).toBe(409);
  expect(await tables.Messages.where({ id: messageId }).first()).toMatchObject({
    ciphertext: "original",
    revision: 1,
  });
});

test("a blocked DM cannot be deleted but the same pair can delete in a den", async () => {
  const owner = viewer as string;
  await tables.Blocks.create({ blockedId: owner, blockerId: peer });
  const blocked = await remove();
  expect(blocked.status).toBe(403);
  expect(await tables.Messages.where({ id: messageId }).first()).toMatchObject({
    deletedAt: null,
  });
  await tables.MessageConversations.where({ id: conversationId }).updateFirst({
    _type: "DEN",
    ownerId: owner,
  });
  const removed = await remove();
  expect(removed.status).toBe(200);
});

test.each(["deleted", "expired"] as const)(
  "a message changed to %s after the read rejects the persisted edit",
  async (reason) => {
    const commit = databaseExports.commitMessageSearchMutation;
    const gate = spyOn(
      databaseExports,
      "commitMessageSearchMutation"
    ).mockImplementation(async (input) => {
      const time = toPrismaDateTime(
        reason === "deleted" ? new Date() : new Date(0)
      );
      await tables.Messages.where({ id: messageId }).updateFirst(
        reason === "deleted" ? { deletedAt: time } : { createdAt: time }
      );
      return commit(input);
    });
    try {
      const response = await patch({ ciphertext: "racing", iv: "iv" });
      expect(response.status).toBe(409);
      expect(
        await tables.Messages.where({ id: messageId }).first()
      ).toMatchObject({ ciphertext: "original", revision: 1 });
      expect(
        await tables.MessageSearchOutbox.where({ conversationId }).all()
      ).toEqual([]);
    } finally {
      gate.mockRestore();
    }
  }
);

test("a BullMQ connection interruption leaves a committed edit in the durable outbox", async () => {
  const queue = getQueue(MESSAGE_SEARCH_LIVE_QUEUE);
  await queue.waitUntilReady();
  await queue.close();
  try {
    const response = await patch({ ciphertext: "committed", iv: "iv" });
    expect(response.status).toBe(200);
    expect(
      await tables.Messages.where({ id: messageId }).first()
    ).toMatchObject({ ciphertext: "committed", revision: 2 });
    expect(
      await tables.MessageSearchOutbox.where({ conversationId }).first()
    ).toMatchObject({ completedAt: null, messageId, revision: 2 });
  } finally {
    await closeQueueConnections();
  }
});

test("interrupting the Redis publish connection after PostgreSQL commits does not fail an edit", async () => {
  const commit = databaseExports.commitMessageSearchMutation;
  const gate = spyOn(
    databaseExports,
    "commitMessageSearchMutation"
  ).mockImplementation(async (input) => {
    const mutation = await commit(input);
    redis.disconnect();
    return mutation;
  });
  try {
    const response = await patch({ ciphertext: "committed", iv: "iv" });
    expect(response.status).toBe(200);
    expect(
      await tables.Messages.where({ id: messageId }).first()
    ).toMatchObject({ ciphertext: "committed", revision: 2 });
  } finally {
    gate.mockRestore();
    if (redis.status !== "ready") {
      await redis.connect();
    }
  }
});
