import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import { closePrisma, prisma, redis } from "@asm/db";

// Service-backed coverage for GET posts trending.
// Unit keeps snapshot pinning, fallback, ordering, and the engagement-gate
// contracts against doubles. This file proves a real live ranking page
// against stored posts.
if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error(
    "Run posts trending integration tests with bun run test --integration."
  );
}

const tables = prisma.orm.public;
let viewer: string | null;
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
  viewer = null;
  author = `trending-author-${crypto.randomUUID()}`;
  await createUser(author);
  const post = await tables.Posts.create({
    content: "Trending",
    trendingScore: 9999,
    userId: author,
  });
  postId = post.id;
  await tables.Comments.create({
    content: "A reaction",
    postId,
    userId: author,
  });
});

afterEach(async () => {
  await tables.Posts.where({ id: postId }).deleteAndCount();
  await tables.Users.where({ id: author }).deleteAndCount();
});

afterAll(async () => {
  redis.disconnect();
  await closePrisma();
});

test("serves a live trending page from real storage", async () => {
  const response = await GET(
    new Request("http://localhost/api/posts/trending")
  );
  expect(response.status).toBe(200);
  const body = (await response.json()) as { posts: { id: string }[] };
  expect(body.posts.map((post) => post.id)).toContain(postId);
});
