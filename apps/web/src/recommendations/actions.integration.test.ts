import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import { closePrisma, FYP_PROFILE_KEY_PREFIX, prisma, redis } from "@asm/db";

if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error(
    "Run recommendation actions integration tests with bun run test --integration."
  );
}

const tables = prisma.orm.public;
let viewer: string;
let signedIn: boolean;
let author: string;
let postId: string;
const suggestionVersionKey = () => `rec:suggestions:version:${viewer}`;

mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => (signedIn ? { user: { id: viewer } } : null),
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
  signedIn = true;
  viewer = `rec-actions-${crypto.randomUUID()}`;
  author = `rec-author-${crypto.randomUUID()}`;
  await Promise.all([createUser(viewer), createUser(author)]);
  const post = await tables.Posts.create({
    content: "Hide me",
    userId: author,
  });
  postId = post.id;
});

afterEach(async () => {
  await tables.RecommendationEvents.where({ userId: viewer }).deleteAndCount();
  await tables.Posts.where({ id: postId }).deleteAndCount();
  await tables.Users.where((user) =>
    user.id.in([viewer, author])
  ).deleteAndCount();
  await redis.del(`${FYP_PROFILE_KEY_PREFIX}${viewer}`, suggestionVersionKey());
});

afterAll(async () => {
  await closePrisma();
  redis.disconnect();
});

test("concurrent and repeated hides write one durable dismissal and invalidate the profile", async () => {
  expect(await redis.get(suggestionVersionKey())).toBeNull();

  await Promise.all([
    hideRecommendationPost(postId),
    hideRecommendationPost(postId),
  ]);
  const firstVersion = await redis.get(suggestionVersionKey());
  expect(firstVersion).toBeTruthy();
  await hideRecommendationPost(postId);
  expect(await redis.get(suggestionVersionKey())).not.toBe(firstVersion);
  expect(
    await tables.RecommendationEvents.where({ userId: viewer }).all()
  ).toMatchObject([
    {
      dedupeKey: `not_interested:${viewer}:${postId}`,
      eventType: "NOT_INTERESTED",
      postId,
      userId: viewer,
    },
  ]);
});

test("unhide removes only the dismissal and invalidates the profile even on retry", async () => {
  await hideRecommendationPost(postId);
  const unrelated = await tables.RecommendationEvents.create({
    eventType: "IMPRESSION",
    postId,
    userId: viewer,
  });
  const hiddenVersion = await redis.get(suggestionVersionKey());
  expect(hiddenVersion).toBeTruthy();
  await unhideRecommendationPost(postId);
  const unhiddenVersion = await redis.get(suggestionVersionKey());
  expect(unhiddenVersion).toBeTruthy();
  expect(unhiddenVersion).not.toBe(hiddenVersion);
  expect(
    await tables.RecommendationEvents.where({ userId: viewer }).all()
  ).toMatchObject([{ id: unrelated.id }]);

  await expect(unhideRecommendationPost(postId)).resolves.toBeUndefined();
  expect(await redis.get(suggestionVersionKey())).not.toBe(unhiddenVersion);
});

test("hiding a missing post throws without writing", async () => {
  const missing = crypto.randomUUID();
  await expect(hideRecommendationPost(missing)).rejects.toThrow(
    "Post not found"
  );
  expect(
    await tables.RecommendationEvents.where({ userId: viewer }).all()
  ).toHaveLength(0);
});

test("hide and unhide require a signed-in session", async () => {
  await hideRecommendationPost(postId);
  signedIn = false;
  await expect(hideRecommendationPost(postId)).rejects.toThrow(
    "Sign in to do that"
  );
  await expect(unhideRecommendationPost(postId)).rejects.toThrow(
    "Sign in to do that"
  );
  expect(
    await tables.RecommendationEvents.where({ userId: viewer }).all()
  ).toHaveLength(1);
});
