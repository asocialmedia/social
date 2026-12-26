import {
  afterAll,
  afterEach,
  beforeEach,
  expect,
  mock,
  spyOn,
  test,
} from "bun:test";

import {
  and,
  closePrisma,
  externalPostId,
  findExternalPost,
  prisma,
  redis,
  toPrismaDateTime,
  upsertExternalPostSnapshot,
} from "@asm/db";
import { BlueskyClient } from "@asm/protocols/bluesky";

import { disposableUsers } from "@/lib/test-support/disposable-users";

const users = disposableUsers("Post visit tests");
const tables = prisma.orm.public;
let visitor: string;
let author: string;
let viewer: string | null;
let postId: string;
let uri: string;

mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => (viewer ? { user: { id: viewer } } : null),
}));
const { POST } = await import("./route");

const history = () => `user:post-visits:${visitor}`;
const nativeVisits = () => tables.PostVisits.where({ userId: visitor }).all();
const externalVisits = () =>
  tables.ExternalEngagements.where({ userId: visitor }).all();

beforeEach(async () => {
  [visitor, author] = await Promise.all([users.create(), users.create()]);
  viewer = visitor;
  ({ id: postId } = await tables.Posts.create({
    content: "Visit fixture",
    userId: author,
  }));
  uri = `at://did:plc:12345/app.bsky.feed.post/${crypto.randomUUID()}`;
});

afterEach(async () => {
  await redis.del(history());
  await users.clean();
  await tables.ExternalPosts.where({
    id: externalPostId(uri),
  }).deleteAndCount();
});

afterAll(async () => {
  redis.disconnect();
  await closePrisma();
});

function visit(body: unknown) {
  return POST(
    new Request("http://localhost/api/posts/visit", {
      body: JSON.stringify(body),
      method: "POST",
    })
  );
}

function snapshot() {
  return {
    author: {
      avatarUrl: "https://avatar.test/pic.jpg",
      description: "Bio",
      displayName: "Alice",
      handle: "alice.bsky.social",
      id: "did:plc:12345",
      labels: [],
      source: "bluesky" as const,
      upstreamCounts: { followers: 1, following: 1, posts: 1 },
      url: "https://bsky.app/profile/alice.bsky.social",
    },
    createdAt: new Date().toISOString(),
    id: uri,
    indexedAt: new Date().toISOString(),
    labels: [],
    languages: ["en"],
    media: [],
    revision: "rev1",
    segments: [{ text: "Verified upstream text" }],
    source: "bluesky" as const,
    text: "Verified upstream text",
    upstreamCounts: { likes: 5, quotes: 0, replies: 2, reposts: 1 },
    url: "https://bsky.app/profile/alice.bsky.social/post/123",
  };
}

test("rejects unauthorized, malformed and missing visits without storing them", async () => {
  viewer = null;
  const guest = await visit({ postId });
  viewer = visitor;
  const malformed = await visit({});
  const missing = await visit({ postId: crypto.randomUUID() });
  expect([guest.status, malformed.status, missing.status]).toEqual([
    401, 400, 404,
  ]);
  expect(await nativeVisits()).toEqual([]);
  expect(await redis.exists(history())).toBe(0);
});

test("upserts a single native visit and maintains a bounded Redis history", async () => {
  const pipeline = redis.pipeline();
  for (let index = 0; index < 50; index += 1) {
    pipeline.zadd(history(), index, `asm:old-${index}`);
  }
  await pipeline.exec();
  const response = await visit({ postId });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ success: true, type: "asm" });
  const where = tables.PostVisits.where((row) =>
    and(row.postId.eq(postId), row.userId.eq(visitor))
  );
  await where.updateFirst({ visitedAt: toPrismaDateTime(new Date(0)) });
  const repeated = await visit({ postId });
  expect(repeated.status).toBe(200);
  const records = await nativeVisits();
  expect(records).toEqual([
    expect.objectContaining({ postId, userId: visitor }),
  ]);
  expect(records[0]?.visitedAt).not.toEqual(toPrismaDateTime(new Date(0)));
  expect(await redis.zscore(history(), `asm:${postId}`)).not.toBeNull();
  expect(await redis.zscore(history(), "asm:old-0")).toBeNull();
  expect(await redis.zcard(history())).toBe(50);
});

test("stores a verified Bluesky snapshot and engagement from an uncached visit", async () => {
  const verified = snapshot();
  const getPosts = spyOn(BlueskyClient.prototype, "getPosts").mockResolvedValue(
    [verified]
  );
  try {
    const response = await visit({
      externalPost: { ...verified, text: "Unverified browser text" },
      postId: uri,
      uri,
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true, type: "bluesky" });
    expect(getPosts).toHaveBeenCalledWith([uri]);
    const stored = await tables.ExternalPosts.first({
      id: externalPostId(uri),
    });
    expect(stored?.snapshot).toMatchObject({ text: verified.text });
    expect(await externalVisits()).toEqual([
      expect.objectContaining({
        externalPostId: externalPostId(uri),
        userId: visitor,
      }),
    ]);
    expect(await redis.zscore(history(), `bsky:${uri}`)).not.toBeNull();

    const cached = await visit({ uri });
    expect(cached.status).toBe(200);
    expect(getPosts).toHaveBeenCalledTimes(1);
    expect(await externalVisits()).toHaveLength(1);
  } finally {
    getPosts.mockRestore();
  }
});

test("refuses an unavailable cached Bluesky post without adding engagement", async () => {
  const id = await upsertExternalPostSnapshot(snapshot());
  await tables.ExternalPosts.where({ id }).updateFirst({ available: false });
  expect(await findExternalPost(uri)).toMatchObject({ available: false });
  const response = await visit({ postId: uri, uri });
  expect(response.status).toBe(404);
  expect(await response.json()).toEqual({ error: "Post deleted" });
  expect(await externalVisits()).toEqual([]);
  expect(await redis.exists(history())).toBe(0);
});
