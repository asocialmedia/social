import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import { closePrisma, prisma, redis } from "@asm/db";

// Service-backed coverage for comment server actions.
// Unit keeps stipend/weighted awards, fan-out, media-claim, and exact-reversal
// contracts against doubles. This file proves submit/delete against stored
// posts and comments with a mocked session.
if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error(
    "Run comment actions integration tests with bun run test --integration."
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
const { deleteComment, submitComment } = await import("./actions");

async function createUser(id: string): Promise<void> {
  await tables.Users.create({
    displayName: id,
    email: `${id}@example.test`,
    id,
    username: id,
  });
}

beforeEach(async () => {
  viewer = `comment-actor-${crypto.randomUUID()}`;
  fixtureViewer = viewer;
  author = `comment-post-author-${crypto.randomUUID()}`;
  await Promise.all([createUser(viewer as string), createUser(author)]);
  const post = await tables.Posts.create({
    content: "Action post",
    userId: author,
  });
  postId = post.id;
});

afterEach(async () => {
  const comments = await tables.Comments.where({ postId }).all();
  for (const comment of comments) {
    // oxlint-disable-next-line no-await-in-loop -- cleanup is sequential by design
    await tables.Comments.where({ id: comment.id }).deleteAndCount();
  }
  await tables.Posts.where({ id: postId }).deleteAndCount();
  await tables.Users.where((user) =>
    user.id.in([fixtureViewer, author])
  ).deleteAndCount();
});

afterAll(async () => {
  redis.disconnect();
  await closePrisma();
});

test("submits and soft-deletes a comment via real storage", async () => {
  viewer = viewer as string;
  const post = await tables.Posts.where({ id: postId }).first();
  if (!post) {
    throw new Error("post fixture missing");
  }
  const created = await submitComment({ content: "Hello", post });
  expect(created.id).toBeString();
  const deleted = await deleteComment(created.id);
  expect(deleted.deletedAt).not.toBeNull();
});

test("rejects unauthenticated submissions", async () => {
  viewer = null;
  const post = await tables.Posts.where({ id: postId }).first();
  if (!post) {
    throw new Error("post fixture missing");
  }
  await expect(submitComment({ content: "Hi", post })).rejects.toThrow(
    "Unauthorized"
  );
});
