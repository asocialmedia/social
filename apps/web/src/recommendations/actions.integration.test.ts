import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import { closePrisma, prisma } from "@asm/db";

// Service-backed coverage for recommendation hide/unhide actions.
// Unit keeps validation, idempotency-shape, and missing-post contracts against
// doubles. This file proves the atomic upsert and exact reversal against real
// unique constraints with a mocked session.
if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error(
    "Run recommendation actions integration tests with bun run test --integration."
  );
}

const tables = prisma.orm.public;
let viewer: string | null;
let author: string;
let postId: string;

mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => (viewer ? { user: { id: viewer } } : null),
}));
const { hideRecommendationPost, unhideRecommendationPost } =
  await import("./actions");

async function createUser(id: string): Promise<void> {
  await tables.Users.create({
    displayName: id,
    email: `${id}@example.test`,
    id,
    username: id,
  });
}

beforeEach(async () => {
  viewer = `rec-actions-${crypto.randomUUID()}`;
  author = `rec-author-${crypto.randomUUID()}`;
  await Promise.all([createUser(viewer as string), createUser(author)]);
  const post = await tables.Posts.create({
    content: "Hide me",
    userId: author,
  });
  postId = post.id;
});

afterEach(async () => {
  await tables.RecommendationEvents.where((row) =>
    row.userId.in([viewer as string])
  ).deleteAndCount();
  await tables.Posts.where({ id: postId }).deleteAndCount();
  await tables.Users.where((user) =>
    user.id.in([viewer as string, author])
  ).deleteAndCount();
});

afterAll(closePrisma);

test("hide is an atomic upsert and unhide reverses it exactly", async () => {
  await hideRecommendationPost(postId);
  await hideRecommendationPost(postId);
  const stored = await tables.RecommendationEvents.where({
    userId: viewer as string,
  }).all();
  expect(stored).toHaveLength(1);
  await unhideRecommendationPost(postId);
  const after = await tables.RecommendationEvents.where({
    userId: viewer as string,
  }).all();
  expect(after).toHaveLength(0);
});

test("hiding a missing post throws without writing", async () => {
  const missing = crypto.randomUUID();
  await expect(hideRecommendationPost(missing)).rejects.toThrow();
  const stored = await tables.RecommendationEvents.where({
    userId: viewer as string,
  }).all();
  expect(stored).toHaveLength(0);
});
