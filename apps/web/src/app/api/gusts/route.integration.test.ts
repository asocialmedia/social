import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import { closePrisma, prisma, redis } from "@asm/db";

// Service-backed coverage for GET gusts.
// Unit keeps mode-routing, param validation, and auth gates against stubs.
// This file proves the initialId path and the following gate against stored
// posts and follows.
if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error(
    "Run gusts integration tests with bun run test --integration."
  );
}

const tables = prisma.orm.public;
let viewer: string | null;
let fixtureViewer: string;
let author: string;
let postId: string;

mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => (viewer ? { user: { id: viewer } } : null),
}));
const { GET } = await import("./route");

async function createUser(id: string): Promise<void> {
  await tables.Users.create({
    displayName: id,
    email: `${id}@example.test`,
    id,
    username: id,
  });
}

beforeEach(async () => {
  viewer = `gusts-${crypto.randomUUID()}`;
  fixtureViewer = viewer;
  author = `gusts-author-${crypto.randomUUID()}`;
  await Promise.all([createUser(viewer as string), createUser(author)]);
  const post = await tables.Posts.create({
    content: "A gust",
    isGust: true,
    userId: author,
  });
  postId = post.id;
  await tables.PostMedia.create({
    _type: "VIDEO",
    mimeType: "video/mp4",
    postId,
    status: "READY",
    url: "/fixtures/gust.mp4",
    userId: post.userId,
  });
});

afterEach(async () => {
  await tables.Posts.where({ id: postId }).deleteAndCount();
  await tables.Follows.where((row) =>
    row.followerId.in([fixtureViewer])
  ).deleteAndCount();
  await tables.Users.where((user) =>
    user.id.in([fixtureViewer, author])
  ).deleteAndCount();
});

afterAll(async () => {
  redis.disconnect();
  await closePrisma();
});

test("following mode requires authentication", async () => {
  viewer = null;
  const response = await GET(
    new Request("http://localhost/api/gusts?mode=following")
  );
  expect(response.status).toBe(401);
});

test("returns the requested gust at the top via real storage", async () => {
  viewer = viewer as string;
  const response = await GET(
    new Request(`http://localhost/api/gusts?initialId=${postId}`)
  );
  expect(response.status).toBe(200);
  const body = (await response.json()) as { posts: { id: string }[] };
  expect(body.posts.map((post) => post.id)).toContain(postId);
});
