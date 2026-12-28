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
mock.module("next/cache", () => ({ revalidateTag: () => {} }));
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

test("a queued native comment cannot publish after switching accounts", async () => {
  const response = await createCommentRequest({
    content: "Previous viewer's draft",
    expectedViewerId: author,
    submissionId: crypto.randomUUID(),
  });
  expect(response.status).toBe(409);
  expect(await tables.Comments.where({ postId }).all()).toEqual([]);
});

test("creates and lists a comment via real storage", async () => {
  const created = await createCommentRequest({
    content: "First!",
    expectedViewerId: fixtureViewer,
    submissionId: crypto.randomUUID(),
  });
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

test("a GIF-only Eddie carries safe metadata through creation, refresh and removal", async () => {
  const media = await tables.PostMedia.create({
    _type: "IMAGE",
    userId: fixtureViewer,
    mimeType: "image/gif",
    status: "QUARANTINED",
    altText: "Not reviewed yet",
    url: "https://example.test/quarantine",
  });
  try {
    const created = await createCommentRequest({
      content: "",
      mediaIds: [media.id],
    });
    expect(created.status).toBe(200);
    const body = await created.json();
    expect(body).toMatchObject({
      attachments: [
        {
          id: media.id,
          type: "IMAGE",
          mimeType: "image/gif",
          status: "QUARANTINED",
          altText: null,
        },
      ],
    });
    expect(body).not.toHaveProperty("postMedias");
    expect(JSON.stringify(body)).not.toContain("example.test/quarantine");
    await tables.PostMedia.where({ id: media.id }).updateFirst({
      status: "READY",
    });
    const listed = await listComments();
    expect(await listed.json()).toMatchObject({
      comments: [{ attachments: [{ id: media.id, status: "READY" }] }],
    });
    viewer = null;
    const guest = await listComments();
    expect(await guest.json()).toMatchObject({
      comments: [{ attachments: [] }],
    });
    viewer = fixtureViewer;
    await tables.Comments.where({ id: body.id }).updateFirst({ deleted: true });
    const removed = await listComments();
    expect(await removed.json()).toMatchObject({
      comments: [{ attachments: [] }],
    });
  } finally {
    await tables.PostMedia.where({ id: media.id }).deleteAndCount();
  }
});

const { PATCH: changePost } = await import("../controls/route");
function update(body: unknown) {
  return changePost(
    new Request("http://localhost/api/posts/test/controls", {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
    context()
  );
}

test("only the author can edit, with a revision check and a separate reply policy", async () => {
  const response1 = await update({ content: "Changed", editCount: 0 });
  expect(response1.status).toBe(404);
  viewer = author;
  const response2 = await update({
    userId: fixtureViewer,
    replyPolicy: "closed",
  });
  expect(response2.status).toBe(400);
  const response3 = await update({ replyPolicy: "closed" });
  expect(response3.status).toBe(200);
  const result = await update({ content: "Changed", editCount: 0 });
  expect(await result.json()).toMatchObject({
    post: {
      content: "Changed",
      editCount: 1,
      replyPolicy: "closed",
      editedAt: expect.any(String),
    },
  });
  const response4 = await update({ content: "Stale", editCount: 0 });
  expect(response4.status).toBe(409);
  const response5 = await update({ content: "   ", editCount: 1 });
  expect(response5.status).toBe(400);
  await tables.Posts.where({ id: postId }).updateFirst({ editCount: 5 });
  const response6 = await update({ content: "Six", editCount: 5 });
  expect(response6.status).toBe(403);
  const response7 = await update({ replyPolicy: "everyone" });
  expect(response7.status).toBe(200);
});

test("followers-only checks the direction of the follow and closing keeps old Eddies readable", async () => {
  await tables.Posts.where({ id: postId }).updateFirst({
    replyPolicy: "followers",
  });
  await tables.Follows.create({
    followerId: author,
    followingId: fixtureViewer,
  });
  const response8 = await createCommentRequest({ content: "Not yet" });
  expect(response8.status).toBe(400);
  await tables.Follows.create({
    followingId: author,
    followerId: fixtureViewer,
  });
  const first = await createCommentRequest({ content: "Allowed" });
  expect(first.status).toBe(200);
  const parent = await first.json();
  await tables.Posts.where({ id: postId }).updateFirst({
    replyPolicy: "closed",
  });
  const response9 = await createCommentRequest({
    content: "Blocked",
    parentId: parent.id,
  });
  expect(response9.status).toBe(400);
  const existing = await listComments();
  expect(await existing.json()).toMatchObject({
    comments: [{ content: "Allowed" }],
  });
});
