import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import { closePrisma, prisma } from "@asm/db";

// Service-backed coverage for getUserData.
// Unit keeps the privacy gate and Bluesky flag mapping against stubs. This
// file proves the totals and flags against stored users, follows, posts, and
// linked accounts.
if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error(
    "Run use-user-data integration tests with bun run test --integration."
  );
}

const tables = prisma.orm.public;
let viewer: string | null;
let owner: string;
let peer: string;

mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => (viewer ? { user: { id: viewer } } : null),
}));
const { getUserData } = await import("./use-user-data");

async function createUser(id: string): Promise<void> {
  await tables.Users.create({
    displayName: id,
    email: `${id}@example.test`,
    id,
    username: id,
  });
}

beforeEach(async () => {
  owner = `owner-${crypto.randomUUID()}`;
  peer = `peer-${crypto.randomUUID()}`;
  await Promise.all([createUser(owner), createUser(peer)]);
  viewer = owner;
  await tables.Follows.create({ followerId: peer, followingId: owner });
  await tables.Posts.create({ content: "Hello", userId: owner });
});

afterEach(async () => {
  await tables.Posts.where((row) =>
    row.userId.in([owner, peer])
  ).deleteAndCount();
  await tables.Follows.where((row) =>
    row.followerId.in([owner, peer])
  ).deleteAndCount();
  await tables.Accounts.where((row) =>
    row.userId.in([owner, peer])
  ).deleteAndCount();
  await tables.Users.where((user) =>
    user.id.in([owner, peer])
  ).deleteAndCount();
});

afterAll(closePrisma);

test("the owner payload includes stored totals", async () => {
  const user = await getUserData(owner);
  expect(user?._count).toMatchObject({ followers: 1, following: 0, posts: 1 });
});

test("private data still requires the session owner", async () => {
  viewer = peer;
  expect(await getUserData(owner)).toBeNull();
});

test("reports Bluesky OAuth connection from the linked account", async () => {
  viewer = owner;
  await tables.Accounts.create({
    accountId: `${owner}.bsky.social`,
    issuer: `${owner}.bsky.social`,
    providerId: "bluesky",
    userId: owner,
  });
  const legacy = await getUserData(owner);
  expect(legacy?.blueskyOAuthConnected).toBe(false);
  await tables.Accounts.where({
    providerId: "bluesky",
    userId: owner,
  }).deleteAndCount();
  await tables.Accounts.create({
    accountId: `${owner}.bsky.social`,
    idToken: "encrypted-session",
    issuer: `${owner}.bsky.social`,
    providerId: "bluesky",
    userId: owner,
  });
  const connected = await getUserData(owner);
  expect(connected?.blueskyOAuthConnected).toBe(true);
});
