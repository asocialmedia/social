import {
  afterAll,
  afterEach,
  beforeEach,
  expect,
  mock,
  spyOn,
  test,
} from "bun:test";

import {
  closePrisma,
  consumeRateLimitSliding,
  createSubscriberConnection,
  messageChannel,
  prisma,
  redis,
  toPrismaDateTime,
} from "@asm/db";

import { DEN_KEY_EPOCH_RATE_LIMIT } from "@/lib/messages/den-rate-limit";
import { disposableUsers } from "@/lib/test-support/disposable-users";

import type { WrappedKeyPayload } from "./route";

const users = disposableUsers("Conversation key tests");
const tables = prisma.orm.public;
const rule = DEN_KEY_EPOCH_RATE_LIMIT;
let viewer: string | null;
let owner: string;
let peer: string;
let other: string;
let stranger: string;
let conversationId: string;

mock.module("@/lib/auth/session", () => ({
  getSessionCheckFromApi: () => ({
    result: viewer ? { user: { id: viewer } } : null,
  }),
}));
const { POST } = await import("./route");
const bucket = (userId: string) => `ratelimit:${rule.bucket}:${userId}:sliding`;
const rows = () =>
  tables.MessageConversationKeys.where({ conversationId }).all();

beforeEach(async () => {
  [owner, peer, other, stranger] = await Promise.all(
    Array.from({ length: 4 }, () => users.create())
  );
  viewer = owner;
  ({ id: conversationId } = await tables.MessageConversations.create({
    _type: "DEN",
    ownerId: owner,
  }));
  await tables.MessageConversationMembers.createAll(
    [owner, peer, other].map((userId) => ({ conversationId, userId }))
  );
});
afterEach(async () => {
  await redis.del(...[owner, peer, other, stranger].map(bucket));
  await tables.MessageConversations.where({
    id: conversationId,
  }).deleteAndCount();
  await users.clean();
});
afterAll(async () => {
  redis.disconnect();
  await closePrisma();
});

function wrap(
  ownerUserId: string,
  version = 1,
  ciphertext = `key-${version}`
): WrappedKeyPayload {
  return { encryptedKey: { ciphertext, iv: "fixture" }, ownerUserId, version };
}

function write(keys: WrappedKeyPayload[]) {
  return POST(
    new Request("http://localhost/api/messages/keys", {
      body: JSON.stringify({ keys }),
      method: "POST",
    }),
    { params: Promise.resolve({ id: conversationId }) }
  );
}

test("fans a complete epoch out to the real roster and stores wrapper snapshots", async () => {
  const keys = [owner, peer, other].map((id) => ({
    ...wrap(id),
    wrapperPublicKey: "snapshot",
    wrapperUserId: owner,
  }));
  const response = await write(keys);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ applied: 3, ok: true });
  const records = await rows();
  expect(records).toHaveLength(3);
  expect(records).toEqual(
    expect.arrayContaining(
      keys.map((key) =>
        expect.objectContaining({
          encryptedKey: key.encryptedKey.ciphertext,
          ownerUserId: key.ownerUserId,
          version: 1,
          wrapperPublicKey: "snapshot",
          wrapperUserId: owner,
        })
      )
    )
  );
});

test("a legacy DM wrap stores null wrappers and defaults to version one", async () => {
  await tables.MessageConversations.where({ id: conversationId }).updateFirst({
    _type: "DM",
  });
  await tables.MessageConversationMembers.where({
    conversationId,
    userId: other,
  }).deleteAndCount();
  const { version: _, ...legacy } = wrap(peer);
  const response = await write([legacy]);
  expect(response.status).toBe(200);
  expect(await rows()).toEqual([
    expect.objectContaining({
      ownerUserId: peer,
      version: 1,
      wrapperPublicKey: null,
      wrapperUserId: null,
    }),
  ]);
});

test("rejects empty, oversized, malformed and unauthorized key payloads", async () => {
  const attempts = [
    [],
    [wrap(owner), wrap(owner), wrap(owner), wrap(owner)],
    [wrap(stranger)],
    [{ ...wrap(peer), wrapperPublicKey: "pub", wrapperUserId: peer }],
    [wrap(peer, 1, "")],
  ];
  const results = await Promise.all(attempts.map(write));
  expect(results.map(({ status }) => status)).toEqual([
    400, 400, 400, 400, 400,
  ]);
  viewer = stranger;
  const nonmember = await write([wrap(owner)]);
  expect(nonmember.status).toBe(404);
  viewer = null;
  const guest = await write([wrap(owner)]);
  expect(guest.status).toBe(401);
  expect(await rows()).toEqual([]);
});

test("uses the conversation-wide epoch limit and heals an existing epoch", async () => {
  const initial = await write([wrap(owner), wrap(peer)]);
  expect(initial.status).toBe(200);
  const tooHigh = await write([wrap(other, 9)]);
  expect(tooHigh.status).toBe(409);
  const heal = await write([wrap(other)]);
  expect(await heal.json()).toEqual({ applied: 1, ok: true });
  const rotate = await write([owner, peer, other].map((id) => wrap(id, 2)));
  expect(await rotate.json()).toEqual({ applied: 3, ok: true });
  expect(await rows()).toHaveLength(6);
});

test("retries report zero and cannot overwrite stored ciphertext or wrapper identity", async () => {
  const keys = [owner, peer, other].map((id) => ({
    ...wrap(id),
    wrapperUserId: owner,
  }));
  const initial = await write(keys);
  expect(await initial.json()).toEqual({ applied: 3, ok: true });
  viewer = peer;
  const retry = await write(
    [owner, peer, other].map((id) => ({
      ...wrap(id, 1, "competitor"),
      wrapperUserId: peer,
    }))
  );
  expect(retry.status).toBe(200);
  expect(await retry.json()).toEqual({ applied: 0, ok: true });
  const stored = await rows();
  expect(stored).toHaveLength(3);
  expect(
    stored.every(
      (row) => row.encryptedKey === "key-1" && row.wrapperUserId === owner
    )
  ).toBe(true);
});

async function race(owners: string[]) {
  const transaction = prisma.transaction.bind(prisma);
  const competing = spyOn(prisma, "transaction").mockImplementationOnce(
    async (work, options) => {
      await tables.MessageConversationKeys.createAll(
        owners.map((ownerUserId) => ({
          conversationId,
          encryptedKey: "winner",
          iv: "winner-iv",
          ownerUserId,
          version: 1,
        }))
      );
      return transaction(work, options);
    }
  );
  try {
    const response = await write([wrap(owner), wrap(peer)]);
    expect(competing).toHaveBeenCalledTimes(1);
    return response;
  } finally {
    competing.mockRestore();
  }
}

test("a genuine unique collision rolls back the entire batch when the winner covered only some pairs", async () => {
  const response = await race([peer]);
  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({
    error: "Another rotation claimed this epoch",
  });
  expect(await rows()).toEqual([
    expect.objectContaining({
      encryptedKey: "winner",
      ownerUserId: peer,
      version: 1,
    }),
  ]);
});

test("a genuine collision with a fully committed competing epoch returns applied zero", async () => {
  const response = await race([owner, peer]);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ applied: 0, ok: true });
  expect(await rows()).toHaveLength(2);
});

test("announces an epoch through Redis after the write commits", async () => {
  const subscription = createSubscriberConnection();
  const received = Promise.withResolvers<unknown>();
  subscription.on("message", (_channel, message) =>
    received.resolve(JSON.parse(message))
  );
  try {
    await subscription.subscribe(messageChannel(conversationId));
    const response = await write([wrap(owner)]);
    expect(response.status).toBe(200);
    const timer = setTimeout(
      () => received.reject(new Error("No epoch announcement received")),
      2000
    );
    try {
      expect(await received.promise).toMatchObject({
        conversationId,
        kind: "keys.rotated",
        userId: owner,
      });
    } finally {
      clearTimeout(timer);
    }
    expect(await rows()).toHaveLength(1);
  } finally {
    subscription.disconnect();
  }
});

test("meters each account before querying and refuses wraps for departed members", async () => {
  await tables.MessageConversationMembers.where({
    conversationId,
    userId: other,
  }).updateFirst({
    leftAt: toPrismaDateTime(new Date()),
  });
  const invalid = await write([wrap(other)]);
  expect(invalid.status).toBe(400);
  expect(await redis.zcard(bucket(owner))).toBe(1);
  expect(await redis.zcard(bucket(peer))).toBe(0);
  await Promise.all(
    Array.from({ length: rule.limit - 1 }, () =>
      consumeRateLimitSliding({ ...rule, identifier: owner })
    )
  );
  const rejected = await write([]);
  expect(rejected.status).toBe(429);
  expect(Number(rejected.headers.get("retry-after"))).toBeGreaterThan(0);
  expect(await rows()).toHaveLength(0);
});
