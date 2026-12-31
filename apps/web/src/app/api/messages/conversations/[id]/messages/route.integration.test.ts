import {
  afterAll,
  afterEach,
  beforeEach,
  expect,
  mock,
  spyOn,
  test,
} from "bun:test";

import { measureLatency, reportLatency } from "@asm/config/local-latency";
import {
  toPrismaDateTime,
  and,
  fromPrismaDateTime,
  closePrisma,
  closeQueueConnections,
  DEN_LIMITS,
  getQueue,
  MESSAGE_SEARCH_LIVE_QUEUE,
  messageActivityChannel,
  messageChannel,
  NOTIFICATIONS_QUEUE,
  parseMessageEvent,
  rawExecute,
  consumeRateLimitSliding,
  prisma,
  privateDeliveryConsent,
  redis,
  unreadMessageCache,
} from "@asm/db";
import { sharedMessage, encryptMessage, decryptMessage } from "@asm/messages";

import {
  DEN_MESSAGE_SEND_HOUR_RATE_LIMIT,
  DEN_MESSAGE_SEND_RATE_LIMIT,
} from "@/lib/messages/den-rate-limit";
import * as messageServer from "@/lib/messages/server";
import { disposableUsers } from "@/lib/test-support/disposable-users";

import hideNotifications from "./test-sql/hide-notifications.sql" with { type: "text" };
import restoreNotifications from "./test-sql/restore-notifications.sql" with { type: "text" };

// Service-backed coverage for GET/POST message transcript.
// Verify transcript windows, send transactions, and side effects through the disposable services.
if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error(
    "Run message transcript integration tests with bun run test --integration."
  );
}

const users = disposableUsers("Message transcript tests");
const tables = prisma.orm.public;
const burst = DEN_MESSAGE_SEND_RATE_LIMIT;
const sustained = DEN_MESSAGE_SEND_HOUR_RATE_LIMIT;
let viewer: string | null;
let peer: string;
let sender: string;
const extraUsers = new Set<string>();
let conversationId: string;
const burstKey = (id: string) => `ratelimit:${burst.bucket}:${id}:sliding`;
const sustainedKey = (id: string) =>
  `ratelimit:${sustained.bucket}:${id}:sliding`;

mock.module("@/lib/auth/session", () => ({
  getSessionCheckFromApi: () => ({
    result: viewer ? { user: { id: viewer } } : null,
  }),
}));
let pendingPush: Promise<unknown>[] | undefined;
mock.module("next/server", () => ({
  after(task: Promise<unknown>) {
    if (!pendingPush) {
      throw new Error("Outside request scope");
    }
    pendingPush.push(task);
  },
}));
const { GET, POST } = await import("./route");

function send(body: Record<string, unknown>, id = conversationId) {
  return POST(
    new Request(
      `http://localhost:3000/api/messages/conversations/${id}/messages`,
      {
        body: JSON.stringify(body),
        headers: { "Content-Type": "application/json" },
        method: "POST",
      }
    ),
    { params: Promise.resolve({ id }) }
  );
}

function validSend(overrides: Record<string, unknown> = {}) {
  return send({
    ciphertext: "sealed",
    iv: "iv",
    ratchetIndex: 0,
    ...overrides,
  });
}

beforeEach(async () => {
  [viewer, peer] = await Promise.all([users.create(), users.create()]);
  sender = viewer;
  ({ id: conversationId } = await tables.MessageConversations.create({}));
  await tables.MessageConversationMembers.createAll([
    { conversationId, userId: viewer as string },
    { conversationId, userId: peer },
  ]);
});

afterEach(async () => {
  const readers = [
    ...new Set([sender, peer, ...extraUsers, ...(viewer ? [viewer] : [])]),
  ];
  const rateKeys = await redis.keys("ratelimit:messages-*");
  const historyKeys = rateKeys.filter((key) =>
    readers.some((id) => key.includes(`:${id}:`))
  );
  await redis.del(
    ...readers.flatMap((id) => [burstKey(id), sustainedKey(id)]),
    ...historyKeys
  );
  await unreadMessageCache.resetMany(readers);
  const queue = getQueue(NOTIFICATIONS_QUEUE);
  const notifications = await tables.Notifications.where({
    conversationId,
  }).all();
  const messages = await tables.Messages.select("id")
    .where({ conversationId })
    .all();
  const outbox = await tables.MessageSearchOutbox.where({
    conversationId,
  }).all();
  await Promise.all([
    ...notifications.map(({ id }) =>
      queue.remove(`notification-created-${id}`)
    ),
    ...messages.flatMap(({ id }) =>
      readers.map((reader) => queue.remove(`message-push-${id}-${reader}`))
    ),
    ...outbox.map(({ id }) =>
      getQueue(MESSAGE_SEARCH_LIVE_QUEUE).remove(`dm-search-${id}`)
    ),
  ]);
  await tables.MessageSearchOutbox.where({ conversationId }).deleteAndCount();
  await tables.MessageConversationChanges.where({
    conversationId,
  }).deleteAndCount();
  await tables.MessageConversations.where({
    id: conversationId,
  }).deleteAndCount();
  if (extraUsers.size) {
    await tables.Users.where((row) =>
      row.id.in([...extraUsers])
    ).deleteAndCount();
    extraUsers.clear();
  }
  await users.clean();
});

afterAll(async () => {
  await closeQueueConnections();
  redis.disconnect();
  await closePrisma();
});

test("requires auth and rejects an outsider and invalid payloads", async () => {
  viewer = null;
  const guest = await validSend();
  expect(guest.status).toBe(401);
  viewer = await users.create();
  const missing = await validSend();
  expect(missing.status).toBe(404);
  viewer = sender;
  const invalid = await validSend({ ciphertext: "" });
  expect(invalid.status).toBe(400);
  const oversized = await validSend({ ciphertext: "x".repeat(150_000) });
  expect(oversized.status).toBe(413);
  expect(await tables.Messages.where({ conversationId }).all()).toEqual([]);
});

test("persists a DM send and exposes it on the transcript", async () => {
  const created = await validSend();
  expect(created.status).toBe(201);
  const createdBody = (await created.json()) as {
    membershipSeq: number | null;
    message: { ciphertext: string; id: string; senderId: string };
  };
  expect(createdBody.message.senderId).toBe(viewer);
  expect(await unreadMessageCache.get(peer)).toBe(1);
  expect(await redis.zcard(burstKey(sender))).toBe(1);
  expect(await redis.zcard(sustainedKey(sender))).toBe(1);
  expect(await tables.Notifications.where({ conversationId }).all()).toEqual(
    []
  );
  const push = await getQueue(NOTIFICATIONS_QUEUE).getJob(
    `message-push-${createdBody.message.id}-${peer}`
  );
  expect(push?.data).toMatchObject({
    messageId: createdBody.message.id,
    recipientId: peer,
  });
  const page = await GET(
    new Request(
      `http://localhost:3000/api/messages/conversations/${conversationId}/messages`
    ),
    { params: Promise.resolve({ id: conversationId }) }
  );
  expect(page.status).toBe(200);
  const pageBody = (await page.json()) as { messages: { id: string }[] };
  expect(pageBody.messages.map((m) => m.id)).toContain(createdBody.message.id);
});

test("a pending push job cannot block realtime or acknowledgement after commit", async () => {
  const queue = getQueue(NOTIFICATIONS_QUEUE);
  const lookup = queue.getJob.bind(queue);
  const stalled = Promise.withResolvers<boolean>();
  const gate = spyOn(queue, "getJob").mockImplementationOnce(async (id) => {
    await stalled.promise;
    return lookup(id);
  });
  const subscriber = redis.duplicate();
  const event = Promise.withResolvers<string>();
  const tasks: Promise<unknown>[] = [];
  pendingPush = tasks;
  let responseTask: Promise<Response> | undefined;
  try {
    subscriber.on("message", (_channel, payload: string) =>
      event.resolve(payload)
    );
    await subscriber.subscribe(messageChannel(conversationId));
    responseTask = validSend();
    const [response, published] = await Promise.race([
      Promise.all([responseTask, event.promise.then(parseMessageEvent)]),
      Bun.sleep(2000).then(() => [null, null] as const),
    ]);
    expect(response?.status).toBe(201);
    const body = await response?.json();
    expect(published).toMatchObject({
      kind: "message.created",
      message: { id: body.message.id },
    });
    expect(await unreadMessageCache.get(peer)).toBe(1);
    expect(gate).toHaveBeenCalledTimes(1);
    expect(tasks).toHaveLength(1);
    stalled.resolve(true);
    await Promise.all(tasks);
    expect(
      await lookup(`message-push-${body.message.id}-${peer}`)
    ).toBeDefined();
  } finally {
    stalled.resolve(true);
    await responseTask;
    await Promise.all(tasks);
    pendingPush = undefined;
    gate.mockRestore();
    subscriber.disconnect();
  }
});

test("rejects a stale ratchet index with the expected value", async () => {
  await validSend();
  const stale = await validSend({ ratchetIndex: 0 });
  expect(stale.status).toBe(409);
  const body = (await stale.json()) as { expectedIndex: number };
  expect(body.expectedIndex).toBe(1);
});

test("does not accrue unread for a muted or departed peer", async () => {
  await tables.MessageConversationMembers.where({
    conversationId,
    userId: peer,
  }).updateFirst({ mutedAt: toPrismaDateTime(new Date()) });
  const response = await validSend();
  expect(response.status).toBe(201);
  expect(await unreadMessageCache.get(peer)).toBeNull();
});

test("429s a saturated burst budget before reading the conversation", async () => {
  const seeded = await Promise.all(
    Array.from({ length: burst.limit }, () =>
      consumeRateLimitSliding({ ...burst, identifier: viewer as string })
    )
  );
  expect(seeded.every(({ allowed }) => allowed)).toBe(true);
  const denied = await validSend();
  expect(await redis.zcard(sustainedKey(sender))).toBe(0);
  expect(denied.status).toBe(429);
  expect(Number(denied.headers.get("retry-after"))).toBeGreaterThan(0);
  const stored = await tables.Messages.where({ conversationId }).all();
  expect(stored).toEqual([]);
});

test("the burst and sustained send budgets are separate buckets", () => {
  expect(burst.bucket).not.toBe(sustained.bucket);
});

test("a stored block prevents sending and a committed send advances the durable unread counter", async () => {
  await tables.Blocks.create({ blockedId: sender, blockerId: peer });
  const denied = await validSend();
  expect(denied.status).toBe(403);
  expect(await tables.Messages.where({ conversationId }).all()).toEqual([]);
  await tables.Blocks.where({
    blockedId: sender,
    blockerId: peer,
  }).deleteAndCount();
  await tables.MessageConversationMembers.where({
    conversationId,
    userId: peer,
  }).updateFirst({ unreadCount: 0 });
  const accepted = await validSend();
  expect(accepted.status).toBe(201);
  expect(
    await tables.MessageConversationMembers.where({
      conversationId,
      userId: peer,
    }).first()
  ).toMatchObject({ unreadCount: 1 });
});

test("history pages seek by timestamp and return disjoint message IDs", async () => {
  const now = Date.now();
  const messages = await tables.Messages.createAll(
    Array.from({ length: 5 }, (_, index) => ({
      ciphertext: `entry-${index}`,
      conversationId,
      createdAt: toPrismaDateTime(new Date(now - index * 1000)),
      iv: "message-iv",
      ratchetIndex: index,
      senderId: peer,
    }))
  );
  const first = await read("limit=2");
  expect(first.status).toBe(200);
  const { messages: page, previousCursor } = await first.json();
  expect(previousCursor).toBeString();
  expect(page.map(({ id }: { id: string }) => id).toSorted()).toEqual(
    messages
      .slice(0, 2)
      .map(({ id }) => id)
      .toSorted()
  );
  const older = await read(
    `limit=2&cursor=${encodeURIComponent(previousCursor)}`
  );
  expect(older.status).toBe(200);
  const { messages: next } = await older.json();
  expect(next.map(({ id }: { id: string }) => id).toSorted()).toEqual(
    messages
      .slice(2, 4)
      .map(({ id }) => id)
      .toSorted()
  );
});

async function makeDen(
  peerState: {
    mutedAt?: ReturnType<typeof toPrismaDateTime>;
    leftAt?: ReturnType<typeof toPrismaDateTime>;
  } = {}
) {
  await tables.MessageConversations.where({ id: conversationId }).updateFirst({
    _type: "DEN",
    membershipSeq: 7,
    name: "Real Den",
    ownerId: sender,
  });
  await tables.MessageConversationMembers.where({
    conversationId,
    userId: sender,
  }).updateFirst({ role: "OWNER" });
  await tables.MessageConversationMembers.where({
    conversationId,
    userId: peer,
  }).updateFirst({ ...peerState, role: "MEMBER", unreadCount: 0 });
}

async function addReaders(
  count: number,
  mutedAt?: ReturnType<typeof toPrismaDateTime>
) {
  const ids = Array.from({ length: count }, () => crypto.randomUUID());
  await tables.Users.createAll(
    ids.map((id) => ({ displayName: "Transcript fixture", id, username: id }))
  );
  for (const id of ids) {
    extraUsers.add(id);
  }
  await tables.MessageConversationMembers.createAll(
    ids.map((userId) => ({ conversationId, mutedAt, unreadCount: 0, userId }))
  );
  return ids;
}

function read(query = "") {
  return GET(
    new Request(
      `http://localhost/api/messages/conversations/${conversationId}/messages?${query}`
    ),
    { params: Promise.resolve({ id: conversationId }) }
  );
}

function seedTranscript(count: number, ciphertextSize?: number) {
  const start = Date.now() - (count + 5) * 1000;
  return tables.Messages.createAll(
    Array.from({ length: count }, (_, index) => ({
      ciphertext: ciphertextSize
        ? "x".repeat(ciphertextSize)
        : `entry-${index}`,
      conversationId,
      createdAt: toPrismaDateTime(new Date(start + index * 1000)),
      creationSequence: index + 1,
      iv: "iv",
      ratchetIndex: index,
      senderId: peer,
    }))
  );
}

test("a send advances only the latest key epoch and echoes the committed roster sequence", async () => {
  await makeDen();
  await tables.MessageConversationKeys.createAll(
    [1, 2].map((version) => ({
      conversationId,
      encryptedKey: "fixture",
      iv: "iv",
      ownerUserId: sender,
      ratchetCounter: 0,
      version,
    }))
  );
  const result = await validSend();
  expect(result.status).toBe(201);
  const body = await result.json();
  expect(body).toMatchObject({
    membershipSeq: 7,
    message: { keyEpoch: 2, ratchetIndex: 0 },
  });
  const epochs = await tables.MessageConversationKeys.where({
    conversationId,
    ownerUserId: sender,
  })
    .orderBy((key) => key.version.asc())
    .all();
  expect(epochs.map(({ ratchetCounter }) => ratchetCounter)).toEqual([0, 1]);
});

test("concurrent sends at the same ratchet index commit one row and retry with the fresh index", async () => {
  const getIndex = messageServer.nextRatchetIndex;
  const ready = Promise.withResolvers<boolean>();
  let arrivals = 0;
  const gate = spyOn(messageServer, "nextRatchetIndex").mockImplementation(
    async (id, userId) => {
      const index = await getIndex(id, userId);
      arrivals += 1;
      if (arrivals === 2) {
        ready.resolve(true);
      }
      if (
        arrivals <= 2 &&
        !(await Promise.race([
          ready.promise,
          Bun.sleep(3000).then(() => false),
        ]))
      ) {
        throw new Error("Both sends must read the same ratchet position");
      }
      return index;
    }
  );
  try {
    const results = await Promise.all([
      validSend({ ciphertext: "one" }),
      validSend({ ciphertext: "two" }),
    ]);
    expect(results.map(({ status }) => status).toSorted()).toEqual([201, 409]);
    const rejected = results.find(({ status }) => status === 409);
    expect(await rejected?.json()).toMatchObject({ expectedIndex: 1 });
    expect(await tables.Messages.where({ conversationId }).all()).toHaveLength(
      1
    );
    expect(
      await tables.MessageSearchOutbox.where({ conversationId }).all()
    ).toHaveLength(1);
  } finally {
    gate.mockRestore();
  }
});

test("a Den send notifies only eligible readers, folds the next send and publishes the committed message", async () => {
  const mutedAt = toPrismaDateTime(new Date());
  await makeDen({ mutedAt });
  const [active, departed] = await addReaders(2);
  await tables.MessageConversationMembers.where({
    conversationId,
    userId: departed,
  }).updateFirst({ leftAt: mutedAt });
  await tables.Blocks.create({ blockedId: sender, blockerId: active });
  const subscriber = redis.duplicate();
  try {
    const event = Promise.withResolvers<string>();
    const conversationEvents = messageChannel(conversationId);
    const recipients = [sender, active, peer].map(messageActivityChannel);
    const departedChannel = messageActivityChannel(departed);
    const activity = new Set<string>();
    const complete = Promise.withResolvers<boolean>();
    subscriber.on("message", (channel, payload: string) => {
      if (channel === conversationEvents) {
        event.resolve(payload);
      } else {
        activity.add(channel);
        if (recipients.every((recipient) => activity.has(recipient))) {
          complete.resolve(true);
        }
      }
    });
    await subscriber.subscribe(
      conversationEvents,
      ...recipients,
      departedChannel
    );
    const result = await validSend();
    expect(result.status).toBe(201);
    const body = await result.json();
    const published = await Promise.race([
      event.promise.then(parseMessageEvent),
      Bun.sleep(1500).then(() => null),
    ]);
    expect(published).toMatchObject({
      conversationId,
      kind: "message.created",
      message: { id: body.message.id },
    });
    const received = await Promise.race([
      complete.promise,
      Bun.sleep(1500).then(() => false),
    ]);
    expect(received).toBe(true);
    expect(activity.has(departedChannel)).toBe(false);
    const first = await tables.Notifications.where({ conversationId }).all();
    expect(first).toMatchObject([{ recipientId: active }]);
    expect(
      await getQueue(NOTIFICATIONS_QUEUE).getJob(
        `message-push-${body.message.id}-${active}`
      )
    ).toBeUndefined();
    expect(await unreadMessageCache.get(active)).toBe(1);
    expect(await unreadMessageCache.get(peer)).toBeNull();
    expect(await unreadMessageCache.get(departed)).toBeNull();
    const next = await validSend({ ratchetIndex: 1 });
    expect(next.status).toBe(201);
    expect(
      await tables.Notifications.where({ conversationId }).all()
    ).toHaveLength(1);
    expect(await unreadMessageCache.get(active)).toBe(2);
    expect(await unreadMessageCache.get(sender)).toBeNull();
  } finally {
    subscriber.disconnect();
  }
});

test("a Den at the member ceiling updates all readers and muted rosters stay silent", async () => {
  await makeDen();
  const gained = await addReaders(DEN_LIMITS.membersMax - 2);
  const first = await validSend();
  expect(first.status).toBe(201);
  const active = await tables.MessageConversationMembers.where({
    conversationId,
    unreadCount: 1,
  }).all();
  expect(active.map(({ userId }) => userId).toSorted()).toEqual(
    [peer, ...gained].toSorted()
  );
  expect(
    await tables.Notifications.where({ conversationId }).all()
  ).toHaveLength(DEN_LIMITS.membersMax - 1);
  await tables.MessageConversationMembers.where((row) =>
    and(row.conversationId.eq(conversationId), row.userId.neq(sender))
  ).updateAndCount({ mutedAt: toPrismaDateTime(new Date()) });
  const second = await validSend({ ratchetIndex: 1 });
  expect(second.status).toBe(201);
  expect(
    await tables.MessageConversationMembers.where({
      conversationId,
      unreadCount: 2,
    }).all()
  ).toEqual([]);
  expect(
    await tables.Notifications.where({ conversationId }).all()
  ).toHaveLength(DEN_LIMITS.membersMax - 1);
});

test("failure writing Den notifications rolls the message, counter and outbox back", async () => {
  await makeDen();
  await rawExecute(hideNotifications);
  try {
    await expect(validSend()).rejects.toThrow();
    expect(await tables.Messages.where({ conversationId }).all()).toEqual([]);
    expect(
      await tables.MessageSearchOutbox.where({ conversationId }).all()
    ).toEqual([]);
    expect(
      await tables.MessageConversationMembers.where({
        conversationId,
        userId: peer,
      }).first()
    ).toMatchObject({ unreadCount: 0 });
  } finally {
    await rawExecute(restoreNotifications);
  }
  expect(await tables.Notifications.where({ conversationId }).all()).toEqual(
    []
  );
  const recovered = await validSend();
  expect(recovered.status).toBe(201);
});

test("Redis and BullMQ interruptions cannot undo a committed send", async () => {
  const push = getQueue(NOTIFICATIONS_QUEUE);
  await push.waitUntilReady();
  await push.close();
  const resolveIndex = messageServer.nextRatchetIndex;
  const gate = spyOn(messageServer, "nextRatchetIndex").mockImplementation(
    async (id, userId) => {
      const index = await resolveIndex(id, userId);
      redis.disconnect();
      return index;
    }
  );
  try {
    const response = await validSend();
    expect(response.status).toBe(201);
    expect(await tables.Messages.where({ conversationId }).all()).toHaveLength(
      1
    );
    expect(
      await tables.MessageSearchOutbox.where({ conversationId }).all()
    ).toHaveLength(1);
  } finally {
    gate.mockRestore();
    if (redis.status !== "ready") {
      await redis.connect();
    }
    await closeQueueConnections();
  }
});

test("a saturated sustained send budget prevents writes and is separate by account", async () => {
  await Promise.all(
    Array.from({ length: sustained.limit }, () =>
      consumeRateLimitSliding({ ...sustained, identifier: sender })
    )
  );
  const denied = await validSend();
  expect(denied.status).toBe(429);
  expect(await tables.Messages.where({ conversationId }).all()).toEqual([]);
  expect(await redis.zcard(burstKey(sender))).toBe(1);
  viewer = peer;
  const other = await validSend();
  expect(other.status).toBe(201);
  expect(await redis.zcard(sustainedKey(peer))).toBe(1);
});

test("transcript limits cap ordinary and walked pages and bound large responses", async () => {
  const rows = await seedTranscript(103);
  const normal = await read("limit=NaN");
  const standard = await normal.json();
  expect(standard.messages).toHaveLength(30);
  const large = await read("walk=1&limit=10000");
  const expanded = await large.json();
  expect(expanded.messages).toHaveLength(100);
  expect(expanded.previousCursor).toBeString();
  expect(expanded.messages.map(({ id }: { id: string }) => id)).toEqual(
    rows.slice(3).map(({ id }) => id)
  );
  await tables.Messages.where({ conversationId }).deleteAndCount();
  await seedTranscript(16, 90_000);
  const packed = await read();
  const raw = await packed.text();
  const bounded = JSON.parse(raw);
  expect(new TextEncoder().encode(raw).byteLength).toBeLessThanOrEqual(
    1024 * 1024
  );
  expect(bounded.messages.length).toBeLessThan(16);
  expect(bounded.messages.length).toBeGreaterThan(0);
  expect(bounded.previousCursor).toBeString();
  const continued = await read(`cursor=${bounded.previousCursor}`);
  expect(continued.status).toBe(200);
  const after = await continued.json();
  expect(after.messages.length + bounded.messages.length).toBe(16);
});

test("anchored and newer paging preserve chronological order and exclude hidden messages", async () => {
  const rows = await seedTranscript(10);
  const anchor = rows.at(4);
  const hidden = rows.at(3);
  if (!anchor || !hidden) {
    throw new Error("Missing paging fixtures");
  }
  await tables.MessageHiddens.create({ messageId: hidden.id, userId: sender });
  const around = await read(`around=${anchor.id}&limit=5`);
  const window = await around.json();
  expect(around.status).toBe(200);
  expect(window.anchorIndex).toBe(2);
  expect(window.messages.map(({ id }: { id: string }) => id)).toEqual([
    rows[1]?.id,
    rows[2]?.id,
    anchor.id,
    rows[5]?.id,
    rows[6]?.id,
  ]);
  expect(window.previousCursor).toBeString();
  expect(window.nextCursor).toBeString();
  const newer = await read(`after=${window.nextCursor}&limit=2`);
  const next = await newer.json();
  expect(next.messages.map(({ id }: { id: string }) => id)).toEqual(
    rows.slice(7, 9).map(({ id }) => id)
  );
  const newest = await read(`after=${next.nextCursor}&limit=2`);
  expect(await newest.json()).toMatchObject({
    messages: [{ id: rows.at(-1)?.id }],
    nextCursor: null,
  });
  const notVisible = await read(`around=${hidden.id}&limit=5`);
  expect(await notVisible.json()).toMatchObject({ anchorIndex: -1 });
  const ambiguous = await read(`after=${anchor.id}&around=${anchor.id}`);
  expect(ambiguous.status).toBe(400);
});

test("stored join, leave, removal and rejoin events constrain Den history but never floor a DM", async () => {
  const rows = await seedTranscript(9);
  const first = rows.at(0);
  if (!first) {
    throw new Error("Missing transcript fixture");
  }
  const at = (offset: number) =>
    toPrismaDateTime(
      new Date(fromPrismaDateTime(first.createdAt).getTime() + offset)
    );
  await tables.MessageConversationMembers.where({
    conversationId,
    userId: sender,
  }).updateFirst({ createdAt: at(1500) });
  const dm = await read();
  expect(await dm.json()).toMatchObject({
    messages: rows.map(({ id }) => ({ id })),
  });
  await makeDen();
  const joined = await read();
  expect(await joined.json()).toMatchObject({
    messages: rows.slice(2).map(({ id }) => ({ id })),
  });
  await tables.MessageConversationMembers.where({
    conversationId,
    userId: sender,
  }).updateFirst({ leftAt: at(2500) });
  const departed = await read();
  expect(await departed.json()).toMatchObject({
    messages: [{ id: rows[2]?.id }],
  });
  const refused = await validSend();
  expect(refused.status).toBe(403);
  await tables.MessageConversationMembers.where({
    conversationId,
    userId: sender,
  }).updateFirst({ leftAt: null });
  await tables.MessageConversationMembershipEvents.createAll([
    { action: "JOINED", actorId: sender, conversationId, createdAt: at(1500) },
    { action: "LEFT", actorId: sender, conversationId, createdAt: at(2500) },
    {
      action: "JOINED",
      actorId: sender,
      conversationId,
      createdAt: at(3500),
    },
    {
      action: "REMOVED",
      actorId: peer,
      conversationId,
      createdAt: at(4500),
      targetUserId: sender,
    },
    {
      action: "JOINED",
      actorId: sender,
      conversationId,
      createdAt: at(5500),
    },
  ]);
  const stints = await read();
  expect(await stints.json()).toMatchObject({
    messages: [rows[2], rows[4], ...rows.slice(6)].map(({ id }) => ({ id })),
  });
});

test("ordinary and anchored reads avoid the Redis paging budgets, while page and walk budgets are separate", async () => {
  const [entry] = await seedTranscript(1);
  const paging = "messages-page";
  const walking = "messages-history-walk";
  const buckets = async () => {
    const keys = await redis.keys("ratelimit:messages-*");
    return keys.filter((key) => key.includes(`:${sender}:`));
  };
  const newest = await read();
  const anchored = await read(`around=${entry.id}`);
  expect(newest.status).toBe(200);
  expect(anchored.status).toBe(200);
  expect(await buckets()).toEqual([]);
  const window = Math.floor(Date.now() / 60_000);
  await redis.mset(
    `ratelimit:${paging}:${sender}:${window}`,
    "600",
    `ratelimit:${walking}:${sender}:${window}`,
    "400"
  );
  const trappedPage = await read(`cursor=${entry.id}`);
  const trappedWalk = await read("walk=1");
  expect(trappedPage.status).toBe(429);
  expect(trappedWalk.status).toBe(429);
  viewer = peer;
  const accepted = await read("walk=1");
  expect(accepted.status).toBe(200);
  viewer = null;
  const denied = await read("walk=1");
  expect(denied.status).toBe(401);
});

test.each(["asm", "bluesky"])(
  "the recipient can open a shared %s post after encrypted delivery",
  async (network) => {
    const url =
      network === "asm"
        ? "https://asocialmedia.cc/posts/12345678"
        : "https://asocialmedia.cc/network/bluesky?uri=at%3A%2F%2Fdid%3Aplc%3Aalice%2Fapp.bsky.feed.post%2F123";
    const payload = sharedMessage(
      network === "asm" ? "12345678" : undefined,
      url,
      "take a look"
    );
    const key = crypto.getRandomValues(new Uint8Array(32));
    const sealed = await encryptMessage(
      key,
      sender,
      0,
      conversationId,
      payload
    );
    const response = await validSend({ ...sealed });
    expect(response.status).toBe(201);
    viewer = peer;
    const page = await GET(
      new Request(
        `http://localhost:3000/api/messages/conversations/${conversationId}/messages`
      ),
      { params: Promise.resolve({ id: conversationId }) }
    );
    expect(page.status).toBe(200);
    const body = (await page.json()) as { messages: (typeof sealed)[] };
    const [row] = body.messages;
    if (!row) {
      throw new Error("Shared message missing");
    }
    expect(row.ciphertext).not.toContain(url);
    const opened = await decryptMessage(key, sender, conversationId, row);
    expect(opened).toEqual(payload);
  }
);

test.each(["DM", "Den"])(
  "%s preserves decryptable history and rejects stale clients after private activation",
  async (kind) => {
    const den = kind === "Den";
    if (den) {
      await makeDen();
    }
    const key = crypto.getRandomValues(new Uint8Array(32));
    const payload = { type: "text" as const, content: "Before migration" };
    const sealed = await encryptMessage(
      key,
      sender,
      0,
      conversationId,
      payload
    );
    const sent = await validSend({ ...sealed });
    expect(sent.status).toBe(201);
    const approve = (userId: string) =>
      privateDeliveryConsent({
        conversationId,
        userId,
        action: "approve",
        version: den ? 2 : 1,
        membershipSeq: den ? 7 : 0,
        groupRoom: den ? `mls_${"a".repeat(43)}` : undefined,
      });
    const first = await approve(sender);
    expect(first.version).toBe(0);
    const second = await approve(peer);
    expect(second.version).toBe(den ? 2 : 1);
    const blocked = await validSend({ ratchetIndex: 1 });
    expect(blocked.status).toBe(409);
    expect(await blocked.json()).toMatchObject({
      code: "PRIVATE_DELIVERY_REQUIRED",
    });
    viewer = peer;
    const response = await read();
    expect(response.status).toBe(200);
    const page = await response.json();
    expect(page.messages).toHaveLength(1);
    expect(
      await decryptMessage(key, sender, conversationId, page.messages[0])
    ).toEqual(payload);
  }
);

if (process.env.ASM_BENCH_CHAT === "1") {
  if (process.env.ASM_BENCH_CLIENTS === "1") {
    const registerClient = (client: "web" | "native") => {
      test(`local latency ${client} DM client`, async () => {
        const lifecycle = await import("../lifecycle/route");
        const detail = await import("../route");
        const delay = Number(process.env.ASM_BENCH_RTT_MS ?? 0);
        if (!Number.isFinite(delay) || delay < 0 || delay > 200) {
          throw new Error("Expected ASM_BENCH_RTT_MS between 0 and 200");
        }
        const detailTimes: number[] = [];
        const context = { params: Promise.resolve({ id: conversationId }) };
        const prefix = `/api/messages/conversations/${conversationId}`;
        const bundle =
          client === "web"
            ? await Bun.build({
                entrypoints: ["apps/web/scripts/chat-client-latency.ts"],
                target: "browser",
              })
            : null;
        const lifecycleTimes: number[] = [];
        const postTimes: number[] = [];
        let reads = 0;
        await using server = Bun.serve({
          hostname: "127.0.0.1",
          port: 0,
          async fetch(request) {
            const path = new URL(request.url).pathname;
            if (path === "/") {
              return new Response("<!doctype html><title>Chat timing</title>", {
                headers: { "Content-Type": "text/html" },
              });
            }
            if (path === "/client.js" && bundle) {
              return new Response(bundle.outputs[0], {
                headers: { "Content-Type": "text/javascript" },
              });
            }
            if (delay && (path === prefix || path.startsWith(`${prefix}/`))) {
              await Bun.sleep(delay);
            }
            if (path === prefix && request.method === "GET") {
              const start = performance.now();
              const response = await detail.GET(request, context);
              detailTimes.push(performance.now() - start);
              return response;
            }
            if (path === `${prefix}/lifecycle` && request.method === "GET") {
              const start = performance.now();
              const response = await lifecycle.GET(request, context);
              lifecycleTimes.push(performance.now() - start);
              return response;
            }
            if (path === `${prefix}/messages`) {
              if (request.method === "POST") {
                const start = performance.now();
                const response = await POST(request, context);
                postTimes.push(performance.now() - start);
                return response;
              }
              reads += 1;
              return GET(request, context);
            }
            return new Response(null, { status: 404 });
          },
        });
        const { origin } = server.url;
        if (client === "native") {
          const child = Bun.spawn(
            [
              "bun",
              "apps/mobile/src/features/messages/lib/client-latency.ts",
              origin,
              conversationId,
              sender,
            ],
            { stdout: "inherit", stderr: "inherit" }
          );
          expect(await child.exited).toBe(0);
        } else {
          const { launch } = await import("puppeteer-core");
          const browser = await launch({
            executablePath: process.env.CHROME_PATH ?? "/usr/bin/google-chrome",
          });
          try {
            const page = await browser.newPage();
            page.on("console", (message) => {
              if (message.text().startsWith("[local latency]")) {
                console.log(message.text());
              }
            });
            await page.goto(origin);
            await page.evaluate(
              async (id, userId) => {
                const url = "/client.js";
                const { run } = await import(url);
                await run(id, userId);
              },
              conversationId,
              sender
            );
          } finally {
            await browser.close();
          }
        }
        expect(detailTimes).toHaveLength(client === "native" ? 20 : 0);
        if (client === "native") {
          reportLatency("native detail handler", detailTimes.slice(2));
        }
        expect(reads).toBe(26);
        // One setup snapshot and ten sends without reuse.
        expect(lifecycleTimes).toHaveLength(11);
        expect(postTimes).toHaveLength(20);
        reportLatency(`${client} lifecycle handler`, lifecycleTimes.slice(2));
        reportLatency(`${client} POST handler`, postTimes.slice(2));
      });
    };
    registerClient("web");
    registerClient("native");
  }
  const registerLatencyTests = (kind: "DM" | "Den") => {
    test(`local latency ${kind} encrypted sends and recipient reads`, async () => {
      if (kind === "Den") {
        await makeDen();
        await addReaders(8);
      }
      const root = crypto.getRandomValues(new Uint8Array(32));
      const payload = {
        type: "text" as const,
        content: "local timing fixture",
      };
      await measureLatency(
        `${kind} encrypt + send`,
        async (index) => {
          const sealed = await encryptMessage(
            root,
            sender,
            index,
            conversationId,
            payload
          );
          const response = await validSend({ ...sealed });
          expect(response.status).toBe(201);
        },
        18
      );
      viewer = peer;
      await measureLatency(`${kind} read + decrypt 20`, async () => {
        const result = await read();
        expect(result.status).toBe(200);
        const page = await result.json();
        expect(page.messages).toHaveLength(20);
        for (const row of page.messages) {
          // oxlint-disable-next-line no-await-in-loop
          const opened = await decryptMessage(
            root,
            sender,
            conversationId,
            row
          );
          expect(opened).toEqual(payload);
        }
      });
    });
    test(`local latency ${kind} old history`, async () => {
      if (kind === "Den") {
        await makeDen();
        await addReaders(8);
      }
      await tables.MessageConversationMembers.where({
        conversationId,
        userId: sender,
      }).updateFirst({
        createdAt: toPrismaDateTime(new Date(Date.now() - 2_000_000)),
      });
      const rows = await seedTranscript(1000, 512);
      const anchor = rows.at(100);
      if (!anchor) {
        throw new Error("Missing history fixture");
      }
      const latest = rows.at(-1);
      if (!latest) {
        throw new Error("Missing latest message");
      }
      await measureLatency(`${kind} latest 30 of 1000`, async () => {
        const result = await read();
        expect(result.status).toBe(200);
        const page = await result.json();
        expect(page.messages).toHaveLength(30);
        expect(page.messages.at(-1)?.id).toBe(latest.id);
      });
      await measureLatency(`${kind} anchored history`, async () => {
        const result = await read(`around=${anchor.id}&limit=50`);
        expect(result.status).toBe(200);
        const page = await result.json();
        expect(page.messages[page.anchorIndex].id).toBe(anchor.id);
      });
    });
  };
  registerLatencyTests("DM");
  registerLatencyTests("Den");
}

test("pausing indexing preserves delivery, unread counts and durable work without publishing search jobs", async () => {
  const previous = process.env.MESSAGE_SEARCH_INDEXING_ENABLED;
  try {
    process.env.MESSAGE_SEARCH_INDEXING_ENABLED = "0";
    const sent = await validSend();
    expect(sent.status).toBe(201);
    const pending = await tables.MessageSearchOutbox.where({
      conversationId,
    }).all();
    expect(pending).toHaveLength(1);
    const [task] = pending;
    if (!task) {
      throw new Error("Missing search outbox");
    }
    const job = await getQueue(MESSAGE_SEARCH_LIVE_QUEUE).getJob(
      `dm-search-${task.id}`
    );
    expect(job).toBeUndefined();
    expect(await unreadMessageCache.get(peer)).toBe(1);
    viewer = peer;
    const result = await read();
    expect(await result.json()).toMatchObject({
      messages: [{ ciphertext: "sealed" }],
    });
  } finally {
    if (previous === undefined) {
      delete process.env.MESSAGE_SEARCH_INDEXING_ENABLED;
    } else {
      process.env.MESSAGE_SEARCH_INDEXING_ENABLED = previous;
    }
  }
});
