import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import {
  closePrisma,
  refreshExternalPost,
  findExternalPost,
  setExternalBlock,
  postViewsCache,
  prisma,
  redis,
  toPrismaDateTime,
  upsertExternalPostSnapshot,
  mutateExternalPost,
  externalPostId,
} from "@asm/db";
import type { ExternalPost } from "@asm/protocols/contracts";

import { post as fixture } from "@/lib/protocols/following-feed-fixtures";
import { disposableUsers } from "@/lib/test-support/disposable-users";

const users = disposableUsers("Bookmarked feed tests");
const tables = prisma.orm.public;
const externalIds: string[] = [];
let viewer: string | null;
let reader: string;
let author: string;
const date = (day: number) =>
  toPrismaDateTime(new Date(Date.UTC(2026, 0, day)));

mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => (viewer ? { user: { id: viewer } } : null),
}));
const lookup = mock((_uris: string[]): Promise<ExternalPost[]> =>
  Promise.resolve([])
);
mock.module("@/lib/protocols/service", () => ({ readBlueskyPosts: lookup }));
let originPost: ExternalPost | null = null;
const batchRead = mock(
  (query: { kind: string; instance: string; ids: string }) => {
    const post = originPost;
    if (!post || query.kind !== "batch") {
      return Promise.resolve({ items: [] });
    }
    return Promise.resolve({
      items: query.ids.split(",").map((id) => ({
        ...post,
        id: `${post.author.id}/statuses/${id}`,
        url: `${post.author.url}/${id}`,
      })),
    });
  }
);
mock.module("@/lib/protocols/mastodon-service", () => ({
  readMastodonResource: batchRead,
}));
const { GET } = await import("./route");

beforeEach(async () => {
  [reader, author] = await Promise.all([users.create(), users.create()]);
  viewer = reader;
  lookup.mockClear();
});
afterEach(async () => {
  await users.clean();
  if (externalIds.length) {
    await tables.ExternalPosts.where((row) =>
      row.id.in(externalIds)
    ).deleteAndCount();
    externalIds.length = 0;
  }
});
afterAll(async () => {
  redis.disconnect();
  await closePrisma();
});

const feed = (gusts = false) =>
  GET(
    new Request(
      `http://localhost/api/posts/bookmarked${gusts ? "?filter=gusts" : ""}`
    )
  );

async function native(content: string, day: number, isGust = false) {
  const post = await tables.Posts.create({
    createdAt: date(day),
    content,
    isGust,
    userId: author,
    viewCount: 4,
  });
  await tables.Bookmarks.create({
    createdAt: date(day),
    postId: post.id,
    userId: reader,
  });
  return post.id;
}

async function external(day: number, damaged = false) {
  const uri = `at://did:plc:alice/app.bsky.feed.post/${crypto.randomUUID()}`;
  const id = await upsertExternalPostSnapshot({
    author: {
      displayName: "Alice",
      handle: "alice.bsky.social",
      id: "did:plc:alice",
      labels: [],
      source: "bluesky",
      upstreamCounts: {},
      url: "https://bsky.app/profile/did:plc:alice",
    },
    createdAt: "2026-01-01T00:00:00.000Z",
    id: uri,
    indexedAt: "2026-01-01T00:00:00.000Z",
    labels: [],
    languages: [],
    media: [],
    revision: "revision",
    segments: [],
    source: "bluesky",
    text: "Bookmarked Bluesky fixture",
    upstreamCounts: { likes: 0, quotes: 0, replies: 0, reposts: 0 },
    url: "https://bsky.app/profile/did:plc:alice/post/123",
  });
  externalIds.push(id);
  if (damaged) {
    await tables.ExternalPosts.where({ id }).updateFirst({
      snapshot: { media: null, source: "bluesky" },
    });
  }
  await tables.ExternalEngagements.create({
    bookmarked: true,
    externalPostId: id,
    updatedAt: date(day),
    userId: reader,
  });
  return uri;
}

test("requires authentication", async () => {
  viewer = null;
  const response = await feed();
  expect(response.status).toBe(401);
});

test("interleaves stored native and Bluesky bookmarks by date, and limits the Gust tab to Gusts", async () => {
  const [first, recent, gust, remote] = await Promise.all([
    native("First", 1),
    native("Recent", 3),
    native("A Gust", 4, true),
    external(2),
  ]);
  await postViewsCache.incrementView(recent);
  const response = await feed();
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    nextCursor: null,
    posts: [
      expect.objectContaining({ id: recent, viewCount: 5 }),
      expect.objectContaining({ id: remote }),
      expect.objectContaining({ id: first, viewCount: 4 }),
    ],
  });
  const other = await feed(true);
  expect(other.status).toBe(200);
  expect(await other.json()).toEqual({
    nextCursor: null,
    posts: [expect.objectContaining({ id: gust })],
  });
});

test("an invalid persisted Bluesky snapshot cannot break the rest of the library", async () => {
  const [post] = await Promise.all([
    native("Healthy bookmark", 1),
    external(2, true),
  ]);
  const response = await feed();
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    nextCursor: null,
    unavailableBluesky: 1,
    posts: [expect.objectContaining({ id: post })],
  });
});

test("a returned source repairs a missing snapshot without moving the bookmark", async () => {
  const uri = await external(1);
  const latest = await native("Newer", 2);
  await refreshExternalPost(uri, null);
  lookup.mockResolvedValueOnce([{ ...fixture("did:plc:alice", 1), id: uri }]);
  const response = await feed();
  expect(await response.json()).toMatchObject({
    posts: [
      { id: latest },
      { id: uri, external: { asm: { bookmarked: true } } },
    ],
  });
  expect(await findExternalPost(uri)).toMatchObject({
    available: true,
    snapshot: { id: uri },
  });
  const next = await feed();
  const page = await next.json();
  expect(page.posts).toHaveLength(2);
  expect(lookup).toHaveBeenCalledTimes(1);
});

test("source outages keep unavailable bookmarks and do not hide healthy peers", async () => {
  const uri = await external(1);
  const other = await external(2);
  await refreshExternalPost(uri, null);
  lookup.mockRejectedValueOnce(new Error("temporary outage"));
  const response = await feed();
  expect(await response.json()).toMatchObject({
    unavailableBluesky: 1,
    posts: [{ id: other }],
  });
  expect(await findExternalPost(uri)).toMatchObject({
    available: false,
    snapshot: null,
  });
  expect(lookup.mock.calls[0]?.[0]).toEqual([uri]);
});

test("blocked authors cannot be restored by the bookmark repair path", async () => {
  await external(1, true);
  await external(2);
  await setExternalBlock(reader, "did:plc:alice", true);
  const next = await feed();
  const page = await next.json();
  expect(page.posts).toEqual([]);
  expect(page).not.toHaveProperty("unavailableBluesky");
  expect(lookup).not.toHaveBeenCalled();
});

test("web and Android library reads hydrate a canonical Mastodon reference only with negotiated capability", async () => {
  const now = new Date().toISOString();
  const uri = "https://mastodon.social/users/artist/statuses/426";
  originPost = {
    id: uri,
    source: "mastodon",
    url: "https://mastodon.social/@artist/426",
    author: {
      id: "https://mastodon.social/users/artist",
      source: "mastodon",
      handle: "artist@mastodon.social",
      url: "https://mastodon.social/@artist",
      displayName: "Artist",
      labels: [],
      upstreamCounts: {},
    },
    text: "A public status",
    segments: [{ text: "A public status" }],
    upstreamCounts: { likes: 0, replies: 0, reposts: 0, quotes: 0 },
    createdAt: now,
    indexedAt: now,
    revision: now,
    countersObservedAt: Date.now(),
    languages: [],
    tags: [],
    labels: [],
    media: [],
  };
  externalIds.push(externalPostId(uri));
  await mutateExternalPost({
    action: "bookmark",
    active: true,
    post: originPost,
    userId: reader,
    uri,
  });
  const legacy = await feed();
  expect(await legacy.json()).toMatchObject({ posts: [] });
  const target = "http://localhost/api/posts/bookmarked?federated=1";
  const request = () => GET(new Request(target));
  const mixed = await request();
  expect(await mixed.json()).toMatchObject({
    posts: [
      { id: uri, external: { source: "mastodon", asm: { bookmarked: true } } },
    ],
  });
  const post = originPost;
  for (const id of Array.from({ length: 20 }, (_, i) => String(500 + i))) {
    const original = `${post.author.id}/statuses/${id}`;
    externalIds.push(externalPostId(original));
    // oxlint-disable-next-line no-await-in-loop -- preserve action order
    await mutateExternalPost({
      action: "bookmark",
      active: true,
      post: { ...post, id: original, url: `${post.author.url}/${id}` },
      userId: reader,
      uri: original,
    });
  }
  batchRead.mockClear();
  const libraryResponse = await request();
  const library = await libraryResponse.json();
  expect(library.posts).toHaveLength(21);
  expect(library.posts.map((entry: { id: string }) => entry.id)).toContain(uri);
  expect(batchRead).toHaveBeenCalledTimes(2);
  expect(
    batchRead.mock.calls.map(([query]) => query.ids.split(",").length)
  ).toEqual([20, 1]);
  originPost = null;
  const unavailable = await request();
  expect(await unavailable.json()).toMatchObject({
    posts: [],
    unavailableMastodon: 21,
  });
  expect(lookup).not.toHaveBeenCalled();
});
