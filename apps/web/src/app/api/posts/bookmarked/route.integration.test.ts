import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import {
  closePrisma,
  postViewsCache,
  prisma,
  redis,
  toPrismaDateTime,
  upsertExternalPostSnapshot,
} from "@asm/db";

import { disposableUsers } from "@/lib/test-support/disposable-users";

const users = disposableUsers("Bookmarked feed tests");
const tables = prisma.orm.public;
const externalIds: string[] = [];
let viewer: string | null;
let reader: string;
let author: string;
const date = (day: number) =>
  toPrismaDateTime(new Date(Date.UTC(2026, 0, day)));

mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => (viewer ? { user: { id: viewer } } : null),
}));
const { GET } = await import("./route");

beforeEach(async () => {
  [reader, author] = await Promise.all([users.create(), users.create()]);
  viewer = reader;
});
afterEach(async () => {
  await users.clean();
  if (externalIds.length) {
    await tables.ExternalPosts.where((row) =>
      row.id.in(externalIds)
    ).deleteAndCount();
    externalIds.length = 0;
  }
});
afterAll(async () => {
  redis.disconnect();
  await closePrisma();
});

const feed = (gusts = false) =>
  GET(
    new Request(
      `http://localhost/api/posts/bookmarked${gusts ? "?filter=gusts" : ""}`
    )
  );

async function native(content: string, day: number, isGust = false) {
  const post = await tables.Posts.create({
    content,
    isGust,
    userId: author,
    viewCount: 4,
  });
  await tables.Bookmarks.create({
    createdAt: date(day),
    postId: post.id,
    userId: reader,
  });
  return post.id;
}

async function external(day: number, damaged = false) {
  const uri = `at://did:plc:alice/app.bsky.feed.post/${crypto.randomUUID()}`;
  const id = await upsertExternalPostSnapshot({
    author: {
      displayName: "Alice",
      handle: "alice.bsky.social",
      id: "did:plc:alice",
      labels: [],
      source: "bluesky",
      upstreamCounts: {},
      url: "https://bsky.app/profile/did:plc:alice",
    },
    createdAt: "2026-01-01T00:00:00.000Z",
    id: uri,
    indexedAt: "2026-01-01T00:00:00.000Z",
    labels: [],
    languages: [],
    media: [],
    revision: "revision",
    segments: [],
    source: "bluesky",
    text: "Bookmarked Bluesky fixture",
    upstreamCounts: { likes: 0, quotes: 0, replies: 0, reposts: 0 },
    url: "https://bsky.app/profile/did:plc:alice/post/123",
  });
  externalIds.push(id);
  if (damaged) {
    await tables.ExternalPosts.where({ id }).updateFirst({
      snapshot: { media: null, source: "bluesky" },
    });
  }
  await tables.ExternalEngagements.create({
    bookmarked: true,
    externalPostId: id,
    updatedAt: date(day),
    userId: reader,
  });
  return uri;
}

test("requires authentication", async () => {
  viewer = null;
  const response = await feed();
  expect(response.status).toBe(401);
});

test("interleaves stored native and Bluesky bookmarks by date, and limits the Gust tab to Gusts", async () => {
  const [first, recent, gust, remote] = await Promise.all([
    native("First", 1),
    native("Recent", 3),
    native("A Gust", 4, true),
    external(2),
  ]);
  await postViewsCache.incrementView(recent);
  const response = await feed();
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    nextCursor: null,
    posts: [
      expect.objectContaining({ id: recent, viewCount: 5 }),
      expect.objectContaining({ id: remote }),
      expect.objectContaining({ id: first, viewCount: 4 }),
    ],
  });
  const other = await feed(true);
  expect(other.status).toBe(200);
  expect(await other.json()).toEqual({
    nextCursor: null,
    posts: [expect.objectContaining({ id: gust })],
  });
});

test("an invalid persisted Bluesky snapshot cannot break the rest of the library", async () => {
  const [post] = await Promise.all([
    native("Healthy bookmark", 1),
    external(2, true),
  ]);
  const response = await feed();
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    nextCursor: null,
    posts: [expect.objectContaining({ id: post })],
  });
});
