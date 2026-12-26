import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import {
  closePrisma,
  getUsernameAliasExpiry,
  prisma,
  toPrismaDateTime,
} from "@asm/db";

import { disposableUsers } from "@/lib/test-support/disposable-users";

const users = disposableUsers("Public profile lookup tests");
const tables = prisma.orm.public;
const totals = { followers: 2, following: 1, posts: 2 };
let viewer: string | null;
let reader: string;
let profile: string;
let mutual: string;
let oldUsername: string;

mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => (viewer ? { user: { id: viewer } } : null),
}));
const { GET } = await import("./route");
const { GET: getById } = await import("../../[userId]/route");

beforeEach(async () => {
  [reader, profile, mutual] = await Promise.all([
    users.create(),
    users.create(),
    users.create(),
  ]);
  viewer = reader;
  oldUsername = `old-${profile}`;
  await Promise.all([
    tables.UsernameAliases.create({
      expiresAt: toPrismaDateTime(getUsernameAliasExpiry()),
      userId: profile,
      username: oldUsername,
    }),
    tables.Posts.createAll(
      ["First profile post", "Second profile post"].map((content) => ({
        content,
        userId: profile,
      }))
    ),
    tables.Follows.createAll([
      { followerId: reader, followingId: profile },
      { followerId: mutual, followingId: profile },
      { followerId: reader, followingId: mutual },
      { followerId: profile, followingId: mutual },
    ]),
  ]);
});

afterEach(users.clean);
afterAll(closePrisma);

function lookup(username: string) {
  return GET(new Request("http://localhost/api/users/username/profile"), {
    params: Promise.resolve({ username }),
  });
}

test("resolves a retained alias to the public profile for guests", async () => {
  viewer = null;
  const response = await lookup(oldUsername.toUpperCase());
  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body).toMatchObject({
    _count: totals,
    followers: [],
    id: profile,
    mutuals: {
      counts: { followers: 0, following: 0 },
      followers: [],
      following: [],
    },
    username: profile,
  });
  expect(body).not.toHaveProperty("email");
});

test("scopes direct and mutual follows to the reader without filtering counts", async () => {
  const response = await lookup(profile);
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    _count: totals,
    followers: [{ followerId: reader }],
    mutuals: {
      counts: { followers: 1, following: 1 },
      followers: [{ id: mutual }],
      following: [{ id: mutual }],
    },
  });
});

test("rejects unknown usernames and expired aliases", async () => {
  await tables.UsernameAliases.where({ username: oldUsername }).updateFirst({
    expiresAt: toPrismaDateTime(new Date("2000-01-01T00:00:00.000Z")),
  });
  const [unknown, expired] = await Promise.all([
    lookup(crypto.randomUUID()),
    lookup(oldUsername),
  ]);
  expect([unknown.status, expired.status]).toEqual([404, 404]);
});

test("the ID lookup also returns totals alongside the viewer-filtered relation", async () => {
  const response = await getById(
    new Request("http://localhost/api/users/profile"),
    {
      params: Promise.resolve({ userId: profile }),
    }
  );
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    _count: totals,
    followers: [{ followerId: reader }],
  });
});
