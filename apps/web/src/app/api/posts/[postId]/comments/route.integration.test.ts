import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import {
  closePrisma,
  prisma,
  readNetworkPreferences,
  redis,
  saveNetworkPreferences,
} from "@asm/db";

import { setAdultBirthday } from "@/lib/test-support/adult-viewer";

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
let communityId: string | undefined;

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

function listComments() {
  return GET(
    new Request(`http://localhost/api/posts/${postId}/comments`),
    context()
  );
}

beforeEach(async () => {
  viewer = `commenter-${crypto.randomUUID()}`;
  fixtureViewer = viewer;
  author = `post-author-${crypto.randomUUID()}`;
  communityId = undefined;
  await Promise.all([createUser(fixtureViewer), createUser(author)]);
  const post = await tables.Posts.create({
    content: "Commentable",
    userId: author,
  });
  postId = post.id;
});

afterEach(async () => {
  await tables.Posts.where({ id: postId }).deleteAndCount();
  if (communityId) {
    await tables.Communities.where({ id: communityId }).deleteAndCount();
  }
  await tables.Users.where((user) =>
    user.id.in([fixtureViewer, author])
  ).deleteAndCount();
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
  const created = await createCommentRequest({ content: "First!" });
  expect(created.status).toBe(200);
  const body = (await created.json()) as { id: string };
  expect(body.id).toBeString();
  const listed = await listComments();
  expect(listed.status).toBe(200);
  expect(await listed.json()).toMatchObject({
    comments: [{ content: "First!", id: body.id }],
  });
});

test.each([
  ["empty content", { content: "" }],
  [
    "two attachments",
    { content: "Two attachments", mediaIds: ["media-1", "media-2"] },
  ],
  ["more than 10000 characters", { content: "a".repeat(10_001) }],
  ["more than 2000 words", { content: "a ".repeat(2001) }],
])("rejects %s without persisting a comment", async (_description, body) => {
  const response = await createCommentRequest(body);
  expect(response.status).toBe(400);
  expect(await response.json()).toMatchObject({ error: expect.any(String) });
  expect(await tables.Comments.where({ postId }).all()).toEqual([]);
});

test("an unlabeled explicit anchor stays hidden until the reader opts in", async () => {
  await tables.Posts.where({ id: postId }).updateFirst({
    explicitContent: true,
  });
  const hidden = await listComments();
  expect(hidden.status).toBe(404);

  await setAdultBirthday(fixtureViewer);
  const { preferences, revision } = await readNetworkPreferences(fixtureViewer);
  await saveNetworkPreferences(
    fixtureViewer,
    { ...preferences, showExplicitContent: true },
    revision
  );
  const allowed = await listComments();
  expect(allowed.status).toBe(200);
});

test("a nonmember cannot read or write comments on a post in a private community", async () => {
  const community = await tables.Communities.create({
    _type: "PRIVATE",
    description: "Private comment fixture",
    name: "Private comment fixture",
    ownerId: author,
    slug: `comment-fixture-${crypto.randomUUID()}`,
  });
  communityId = community.id;
  await tables.Posts.where({ id: postId }).updateFirst({ communityId });

  const hidden = await listComments();
  expect(hidden.status).toBe(404);
  const response = await createCommentRequest({ content: "Hidden comment" });
  expect(response.status).toBe(400);
  expect(await response.json()).toEqual({ error: "Post not found" });
  expect(await tables.Comments.where({ postId }).all()).toEqual([]);
});
