import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import {
  closePrisma,
  postViewsCache,
  prisma,
  redis,
  toPrismaDateTime,
} from "@asm/db";

import { disposableUsers } from "@/lib/test-support/disposable-users";

const users = disposableUsers("Liked post tests");
const tables = prisma.orm.public;
let viewer: string | null;
let reader: string;
let author: string;
mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => (viewer ? { user: { id: viewer } } : null),
}));
const { GET } = await import("./route");

beforeEach(async () => {
  [reader, author] = await Promise.all([users.create(), users.create()]);
  viewer = reader;
});
afterEach(users.clean);
afterAll(async () => {
  redis.disconnect();
  await closePrisma();
});

test("requires authentication", async () => {
  viewer = null;
  const response = await GET();
  expect(response.status).toBe(401);
});

test("returns an empty page when the viewer has no amplifications", async () => {
  const response = await GET();
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ nextCursor: null, posts: [] });
});

test("orders the viewer's amplifications by vote recency and hydrates Redis view deltas", async () => {
  const [first, latest, muted, otherViewer] = await tables.Posts.createAll(
    ["First", "Latest", "Muted", "Other viewer"].map((content) => ({
      content,
      userId: author,
      viewCount: 5,
    }))
  );
  await tables.Votes.createAll([
    {
      createdAt: toPrismaDateTime(new Date(1)),
      postId: first.id,
      userId: reader,
      value: 1,
    },
    {
      createdAt: toPrismaDateTime(new Date(2)),
      postId: latest.id,
      userId: reader,
      value: 1,
    },
    { postId: muted.id, userId: reader, value: -1 },
    { postId: otherViewer.id, userId: author, value: 1 },
  ]);
  await postViewsCache.incrementView(latest.id, { userId: reader });
  const response = await GET();
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    nextCursor: null,
    posts: [
      expect.objectContaining({ id: latest.id, viewCount: 6 }),
      expect.objectContaining({ id: first.id, viewCount: 5 }),
    ],
  });
});
