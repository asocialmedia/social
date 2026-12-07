import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import { closePrisma, prisma, redis } from "@asm/db";

// Service-backed coverage for GET for-you.
// Unit keeps cursor, archive-merge, and explicit-filter contracts against
// stubs. This file proves auth and a real personalized page against stored
// follows and posts.
if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error(
    "Run for-you integration tests with bun run test --integration."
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
  viewer = `foryou-${crypto.randomUUID()}`;
  fixtureViewer = viewer;
  author = `foryou-author-${crypto.randomUUID()}`;
  await Promise.all([createUser(viewer as string), createUser(author)]);
  await tables.Follows.create({
    followerId: viewer as string,
    followingId: author,
  });
  const post = await tables.Posts.create({
    content: "For you",
    userId: author,
  });
  postId = post.id;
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

test("serves a public feed for a guest", async () => {
  viewer = null;
  const response = await GET(new Request("http://localhost/api/posts/for-you"));
  expect(response.status).toBe(200);
});

test("returns followed posts via real storage", async () => {
  const response = await GET(new Request("http://localhost/api/posts/for-you"));
  expect(response.status).toBe(200);
  const body = (await response.json()) as { posts: { id: string }[] };
  expect(body.posts.map((post) => post.id)).toContain(postId);
});
