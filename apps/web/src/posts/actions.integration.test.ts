import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import { closePrisma, prisma, redis } from "@asm/db";

// Service-backed coverage for post server actions.
// Unit keeps auth, no-op reapply, penalty/ledger math, and S3-key handoff
// shape against doubles. This file proves delete persistence and ownership
// against stored rows with a mocked session.
if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error(
    "Run post actions integration tests with bun run test --integration."
  );
}

const tables = prisma.orm.public;
let viewer: string | null;
let postId: string;

mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => (viewer ? { user: { id: viewer } } : null),
}));
mock.module("next/cache", () => ({ revalidateTag: () => {} }));
const { deletePost } = await import("./actions");

async function createUser(id: string): Promise<void> {
  await tables.Users.create({
    displayName: id,
    email: `${id}@example.test`,
    id,
    username: id,
  });
}

beforeEach(async () => {
  viewer = `post-actor-${crypto.randomUUID()}`;
  await createUser(viewer as string);
  const post = await tables.Posts.create({
    content: "Deletable",
    userId: viewer as string,
  });
  postId = post.id;
});

afterEach(async () => {
  await tables.Posts.where({ id: postId })
    .deleteAndCount()
    .catch(() => null);
  if (viewer) {
    await tables.Users.where({ id: viewer })
      .deleteAndCount()
      .catch(() => null);
  }
});

afterAll(async () => {
  redis.disconnect();
  await closePrisma();
});

test("deletes the owner's post via real storage", async () => {
  await deletePost(postId);
  expect(await tables.Posts.where({ id: postId }).first()).toBeNull();
});

test("refuses to delete another user's post", async () => {
  const other = `post-other-${crypto.randomUUID()}`;
  await createUser(other);
  const foreign = await tables.Posts.create({
    content: "Theirs",
    userId: other,
  });
  await expect(deletePost(foreign.id)).rejects.toThrow("Unauthorized");
  await tables.Posts.where({ id: foreign.id }).deleteAndCount();
  await tables.Users.where({ id: other }).deleteAndCount();
});
