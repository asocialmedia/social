import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import {
  and,
  closePrisma,
  closeQueueConnections,
  prisma,
  redis,
  toPrismaDateTime,
} from "@asm/db";

import { disposableUsers } from "@/lib/test-support/disposable-users";

const users = disposableUsers("Post vote tests");
const tables = prisma.orm.public;
let viewer: string | null;
let voter: string;
let author: string;
let postId: string;

mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => (viewer ? { user: { id: viewer } } : null),
}));
const { DELETE, GET, POST } = await import("./route");

const post = () => tables.Posts.first({ id: postId });
const vote = (userId = voter) =>
  tables.Votes.where((row) =>
    and(row.postId.eq(postId), row.userId.eq(userId))
  ).first();
const balance = async (id: string) => {
  const row = await tables.Users.first({ id });
  if (!row) {
    throw new Error("The voter or author fixture is missing.");
  }
  return row.aura;
};
const ledger = () =>
  tables.AuraLogs.where((row) => row.postId.eq(postId))
    .select("amount", "issuerId", "postId", "targetUserId", "_type", "userId")
    .all();
const notifications = () =>
  tables.Notifications.where((row) => row.postId.eq(postId)).all();

beforeEach(async () => {
  [voter, author] = await Promise.all([users.create(), users.create()]);
  await tables.Users.where({ id: voter }).updateFirst({
    aura: 10_000,
    createdAt: toPrismaDateTime(new Date("2020-01-01T00:00:00.000Z")),
  });
  viewer = voter;
  ({ id: postId } = await tables.Posts.create({
    content: "Vote fixture",
    userId: author,
  }));
});

afterEach(async () => {
  await tables.AuraLogs.where((row) => row.postId.eq(postId)).deleteAndCount();
  await users.clean();
});

afterAll(async () => {
  await closeQueueConnections();
  redis.disconnect();
  await closePrisma();
});

function call(
  handler: typeof GET | typeof POST | typeof DELETE,
  method: string,
  value?: number,
  id = postId
) {
  return handler(
    new Request(`http://localhost/api/posts/${id}/votes`, {
      ...(value === undefined ? {} : { body: JSON.stringify({ value }) }),
      method,
    }),
    { params: Promise.resolve({ postId: id }) }
  );
}

function ledgerEntry(type: string, amount: number, recipient: string) {
  return {
    _type: type,
    amount,
    issuerId: voter,
    postId,
    targetUserId: recipient,
    userId: recipient,
  };
}

async function seedVote(
  value: -1 | 1,
  awardedAura: number,
  mutingCostAura = 0
) {
  const [authorAura, voterAura] = await Promise.all([
    balance(author),
    balance(voter),
  ]);
  await Promise.all([
    tables.Posts.where({ id: postId }).updateFirst({ aura: value }),
    tables.Users.where({ id: author }).updateFirst({
      aura: authorAura + awardedAura,
    }),
    tables.Users.where({ id: voter }).updateFirst({
      aura: voterAura + mutingCostAura,
    }),
    tables.Votes.create({
      awardedAura,
      mutingCostAura,
      postId,
      userId: voter,
      value,
    }),
  ]);
  if (value === 1) {
    await tables.Notifications.create({
      _type: "AMPLIFY",
      issuerId: voter,
      postId,
      recipientId: author,
    });
  }
}

test("rejects unauthenticated, invalid and missing-post votes", async () => {
  viewer = null;
  const unauthorized = await call(POST, "POST", 1);
  expect(unauthorized.status).toBe(401);
  viewer = voter;
  const invalid = await call(POST, "POST", 5);
  expect(invalid.status).toBe(400);
  const missing = await call(POST, "POST", 1, crypto.randomUUID());
  expect(missing.status).toBe(404);
  expect(await post()).toMatchObject({ aura: 0 });
  expect(await vote()).toBeNull();
});

test("self-amplification changes the score without an award or notification", async () => {
  const before = await balance(author);
  viewer = author;
  const response = await call(POST, "POST", 1);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ aura: 1, userVote: 1 });
  expect(await post()).toMatchObject({ aura: 1 });
  expect(await vote(author)).toMatchObject({
    awardedAura: 0,
    mutingCostAura: 0,
    value: 1,
  });
  expect(await balance(author)).toBe(before);
  expect(await ledger()).toEqual([]);
  expect(await notifications()).toEqual([]);
});

test("amplifying persists the score, weighted award, open position and notification", async () => {
  const before = await balance(author);
  const response = await call(POST, "POST", 1);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ aura: 1, userVote: 1 });
  expect(await post()).toMatchObject({ aura: 1 });
  expect(await balance(author)).toBe(before + 3);
  expect(await vote()).toMatchObject({
    awardedAura: 3,
    mutingCostAura: 0,
    value: 1,
  });
  expect(await ledger()).toEqual([ledgerEntry("POST_VOTE", 3, author)]);
  expect(await notifications()).toEqual([
    expect.objectContaining({
      _type: "AMPLIFY",
      issuerId: voter,
      postId,
      recipientId: author,
    }),
  ]);
});

test("replacing an amplify with a mute reverses the old credit and charges both positions", async () => {
  const before = await balance(author);
  await seedVote(1, 3);
  const response = await call(POST, "POST", -1);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ aura: -1, userVote: -1 });
  expect(await post()).toMatchObject({ aura: -1 });
  expect(await balance(author)).toBe(before - 3);
  expect(await balance(voter)).toBe(9999);
  expect(await vote()).toMatchObject({
    awardedAura: -3,
    mutingCostAura: -1,
    value: -1,
  });
  const entries = await ledger();
  expect(
    entries.filter((entry) => entry._type === "POST_VOTE_REMOVED")
  ).toEqual([
    ledgerEntry("POST_VOTE_REMOVED", -3, author),
    ledgerEntry("POST_VOTE_REMOVED", -3, author),
  ]);
  expect(entries.filter((entry) => entry._type === "MUTING_COST")).toEqual([
    ledgerEntry("MUTING_COST", -1, voter),
  ]);
  expect(await notifications()).toEqual([]);
});

test.each(["POST", "DELETE"])(
  "%s removes an amplify and reverses the amount stored on the vote",
  async (method) => {
    const before = await balance(author);
    await seedVote(1, 2);
    const response =
      method === "POST"
        ? await call(POST, method, 0)
        : await call(DELETE, method);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ aura: 0, userVote: 0 });
    expect(await post()).toMatchObject({ aura: 0 });
    expect(await vote()).toBeNull();
    expect(await balance(author)).toBe(before);
    expect(await ledger()).toEqual([
      ledgerEntry("POST_VOTE_REMOVED", -2, author),
    ]);
    expect(await notifications()).toEqual([]);
  }
);

test("removing a legacy vote with zero positions updates the score without reversing aura", async () => {
  const before = await balance(author);
  await seedVote(1, 0);
  const response = await call(POST, "POST", 0);
  expect(response.status).toBe(200);
  expect(await post()).toMatchObject({ aura: 0 });
  expect(await vote()).toBeNull();
  expect(await balance(author)).toBe(before);
  expect(await ledger()).toEqual([]);
});

test("removing a mute refunds both stored positions", async () => {
  const before = await balance(author);
  await seedVote(-1, -2, -1);
  const response = await call(DELETE, "DELETE");
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ aura: 0, userVote: 0 });
  expect(await post()).toMatchObject({ aura: 0 });
  expect(await vote()).toBeNull();
  expect(await balance(author)).toBe(before);
  expect(await balance(voter)).toBe(10_000);
  const entries = await ledger();
  expect(entries).toHaveLength(2);
  expect(entries).toEqual(
    expect.arrayContaining([
      ledgerEntry("POST_VOTE", 2, author),
      ledgerEntry("MUTING_COST", 1, voter),
    ])
  );
});

test("deleting a missing vote leaves balances and post score unchanged", async () => {
  const before = await balance(author);
  const response = await call(DELETE, "DELETE");
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ aura: 0, userVote: 0 });
  expect(await post()).toMatchObject({ aura: 0 });
  expect(await vote()).toBeNull();
  expect(await balance(author)).toBe(before);
  expect(await balance(voter)).toBe(10_000);
  expect(await ledger()).toEqual([]);
});

test("GET returns the post score and the requesting viewer's vote", async () => {
  await seedVote(1, 3);
  await tables.Posts.where({ id: postId }).updateFirst({ aura: 3 });
  const response = await call(GET, "GET");
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ aura: 3, userVote: 1 });
  viewer = author;
  const other = await call(GET, "GET");
  expect(await other.json()).toMatchObject({ aura: 3, userVote: 0 });
});
