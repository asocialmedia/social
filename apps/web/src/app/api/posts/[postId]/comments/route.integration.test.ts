import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import { closePrisma, prisma, redis } from "@asm/db";

// Service-backed coverage for post comments POST/GET.
// Unit keeps visibility, validation, and cross-post rejection against stubs.
// This file proves create and list against stored posts and comments.
if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error(
    "Run post comments integration tests with bun run test --integration."
  );
}

const tables = prisma.orm.public;
let viewer: string | null;
let fixtureViewer: string;
let author: string;
let postId: string;
const commentIds: string[] = [];

mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => (viewer ? { user: { id: viewer } } : null),
}));
const { GET, POST } = await import("./route");

async function createUser(id: string): Promise<void> {
  await tables.Users.create({
    displayName: id,
    email: `${id}@example.test`,
    id,
    username: id,
  });
}

function context() {
  return { params: Promise.resolve({ postId }) };
}

function createCommentRequest(body: unknown) {
  return POST(
    new Request(`http://localhost/api/posts/${postId}/comments`, {
      body: JSON.stringify(body),
      headers: { "Content-Type": "application/json" },
      method: "POST",
    }),
    context()
  );
}

beforeEach(async () => {
  viewer = `commenter-${crypto.randomUUID()}`;
  fixtureViewer = viewer;
  author = `post-author-${crypto.randomUUID()}`;
  await Promise.all([createUser(viewer as string), createUser(author)]);
  const post = await tables.Posts.create({
    content: "Commentable",
    userId: author,
  });
  postId = post.id;
});

afterEach(async () => {
  await tables.Posts.where({ id: postId }).deleteAndCount();
  await tables.Users.where((user) =>
    user.id.in([fixtureViewer, author])
  ).deleteAndCount();
  commentIds.length = 0;
});

afterAll(async () => {
  redis.disconnect();
  await closePrisma();
});

test("requires authentication for creates", async () => {
  viewer = null;
  const response = await createCommentRequest({ content: "Hi" });
  expect(response.status).toBe(401);
});

test("creates and lists a comment via real storage", async () => {
  viewer = viewer as string;
  const created = await createCommentRequest({ content: "First!" });
  expect(created.status).toBe(200);
  const body = (await created.json()) as { id: string };
  expect(body.id).toBeString();
  const listed = await GET(
    new Request(`http://localhost/api/posts/${postId}/comments`),
    context()
  );
  expect(listed.status).toBe(200);
});
