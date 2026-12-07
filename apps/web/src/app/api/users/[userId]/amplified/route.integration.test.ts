import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import {
  closePrisma,
  postViewsCache,
  prisma,
  redis,
  toPrismaDateTime,
} from "@asm/db";

import { disposableUsers } from "@/lib/test-support/disposable-users";

const users = disposableUsers("Profile amplification tests");
const tables = prisma.orm.public;
let owner: string;
let author: string;
let reader: string;
let viewer: string | null;
const time = (index: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, index));

mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => (viewer ? { user: { id: viewer } } : null),
}));
const { GET } = await import("./route");

beforeEach(async () => {
  [owner, author, reader] = await Promise.all([
    users.create(),
    users.create(),
    users.create(),
  ]);
  viewer = reader;
});
afterEach(users.clean);
afterAll(async () => {
  redis.disconnect();
  await closePrisma();
});

function feed(cursor?: string) {
  const url = new URL("http://localhost/api/users/profile/amplified");
  if (cursor) {
    url.searchParams.set("cursor", cursor);
  }
  return GET(new Request(url), { params: Promise.resolve({ userId: owner }) });
}

test("requires a session and returns an empty list when the profile has no amplifications", async () => {
  viewer = null;
  const guest = await feed();
  expect(guest.status).toBe(401);
  viewer = reader;
  const empty = await feed();
  expect(empty.status).toBe(200);
  expect(await empty.json()).toEqual({ nextCursor: null, posts: [] });
});

test("reads a profile's positive votes ordered by time and hydrates live views", async () => {
  const [older, recent, muted, another] = await tables.Posts.createAll(
    ["Older", "Recent", "Muted", "Another"].map((content) => ({
      content,
      userId: author,
      viewCount: 5,
    }))
  );
  await tables.Votes.createAll([
    {
      createdAt: toPrismaDateTime(time(1)),
      postId: older.id,
      userId: owner,
      value: 1,
    },
    {
      createdAt: toPrismaDateTime(time(2)),
      postId: recent.id,
      userId: owner,
      value: 1,
    },
    {
      createdAt: toPrismaDateTime(time(3)),
      postId: muted.id,
      userId: owner,
      value: -1,
    },
    {
      createdAt: toPrismaDateTime(time(4)),
      postId: another.id,
      userId: reader,
      value: 1,
    },
  ]);
  await postViewsCache.incrementView(recent.id);
  const response = await feed();
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    nextCursor: null,
    nextCursorAt: null,
    posts: [
      expect.objectContaining({
        amplifiedAt: time(2).toISOString(),
        id: recent.id,
        viewCount: 6,
      }),
      expect.objectContaining({
        amplifiedAt: time(1).toISOString(),
        id: older.id,
        viewCount: 5,
      }),
    ],
  });
});

test("an entirely filtered page returns the vote cursor and the next page remains reachable", async () => {
  const posts = await tables.Posts.createAll(
    Array.from({ length: 21 }, (_, index) => ({
      content: `Amplified fixture ${index}`,
      moderated: index > 0,
      userId: author,
    }))
  );
  await tables.Votes.createAll(
    posts.map(({ id }, index) => ({
      createdAt: toPrismaDateTime(time(index)),
      postId: id,
      userId: owner,
      value: 1,
    }))
  );
  const first = await feed();
  expect(first.status).toBe(200);
  expect(await first.json()).toEqual({
    nextCursor: posts[1].id,
    nextCursorAt: time(1).toISOString(),
    posts: [],
  });
  const continued = await feed(posts[1].id);
  expect(continued.status).toBe(200);
  expect(await continued.json()).toEqual({
    nextCursor: null,
    nextCursorAt: null,
    posts: [expect.objectContaining({ id: posts[0].id })],
  });
});
