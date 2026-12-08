import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  mock,
  test,
} from "bun:test";

import {
  closePrisma,
  prisma,
  recordExternalPostVisit,
  redis,
  toPrismaDateTime,
  upsertExternalPostSnapshot,
} from "@asm/db";
import type { ExternalPost } from "@asm/protocols/contracts";

let userId: string;
let authenticated: boolean;
let upstreamPosts: ExternalPost[];
const tasks: (() => Promise<unknown>)[] = [];
const externalUris: string[] = [];

mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => (authenticated ? { user: { id: userId } } : null),
}));
mock.module("@/lib/protocols/service", () => ({
  readBlueskyPosts: (uris: string[]) =>
    Promise.resolve(upstreamPosts.filter(({ id }) => uris.includes(id))),
}));
mock.module("next/server", () => ({
  // oxlint-disable-next-line promise/prefer-await-to-callbacks -- Next schedules deferred work through a callback.
  after: (callback: () => Promise<unknown>) => tasks.push(callback),
}));

const { GET } = await import("./route");

function historyKey() {
  return `user:post-visits:${userId}`;
}

function externalPost(): ExternalPost {
  const id = `at://did:plc:123/app.bsky.feed.post/${crypto.randomUUID()}`;
  externalUris.push(id);
  return {
    author: {
      avatarUrl: "https://avatar.example.test/pic.jpg",
      description: "Bio",
      displayName: "Alice",
      handle: "alice.bsky.social",
      id: "did:plc:123",
      labels: [],
      source: "bluesky",
      upstreamCounts: { followers: 1, following: 1, posts: 1 },
      url: "https://bsky.app/profile/alice.bsky.social",
    },
    createdAt: "2026-10-17T20:00:00.000Z",
    id,
    indexedAt: "2026-10-17T20:00:00.000Z",
    labels: [],
    languages: ["en"],
    media: [
      {
        alt: "photo",
        type: "image",
        url: "https://bsky.app/img/photo.jpg",
      },
    ],
    revision: "rev1",
    segments: [{ text: "Bluesky post" }],
    source: "bluesky",
    text: "Bluesky post",
    upstreamCounts: { likes: 10, quotes: 0, replies: 2, reposts: 3 },
    url: "https://bsky.app/profile/alice.bsky.social/post/1",
  };
}

async function createPosts(count: number) {
  const posts = Array.from({ length: count }, () => ({
    content: "History fixture",
    id: crypto.randomUUID(),
    userId,
  }));
  await prisma.orm.public.Posts.createAll(posts);
  return posts.map(({ id }) => id);
}

async function recordVisits(postIds: string[]) {
  await prisma.orm.public.PostVisits.createAll(
    postIds.map((postId, index) => ({
      postId,
      userId,
      visitedAt: toPrismaDateTime(new Date(1000 + index)),
    }))
  );
}

async function readHistory(): Promise<
  { id: string; external?: { id: string }; attachments?: { id: string }[] }[]
> {
  const response = await GET();
  expect(response.status).toBe(200);
  const result = await response.json();
  return result.posts;
}

beforeEach(async () => {
  userId = crypto.randomUUID();
  authenticated = true;
  upstreamPosts = [];
  await prisma.orm.public.Users.create({
    displayName: userId,
    id: userId,
    username: userId,
  });
});

afterEach(async () => {
  tasks.length = 0;
  await redis.del(historyKey());
  await prisma.orm.public.Users.where({ id: userId }).deleteAndCount();
  const uris = externalUris.splice(0);
  if (uris.length > 0) {
    await prisma.orm.public.ExternalPosts.where((post) =>
      post.uri.in(uris)
    ).deleteAndCount();
  }
});

afterAll(async () => {
  redis.disconnect();
  await closePrisma();
});

describe("post history with PostgreSQL and Redis", () => {
  test("rejects unauthenticated requests", async () => {
    authenticated = false;
    const response = await GET();
    expect(response.status).toBe(401);
  });

  test("falls back to the 12 most recent durable visits and backfills Redis", async () => {
    const ids = await createPosts(14);
    await recordVisits(ids);

    const newest = ids.toReversed().slice(0, 12);
    const posts = await readHistory();
    expect(posts.map(({ id }) => id)).toEqual(newest);
    await Promise.all(tasks.map((run) => run()));
    expect(await redis.zrevrange(historyKey(), 0, -1)).toEqual(
      newest.map((id) => `asm:${id}`)
    );
  });

  test("returns an empty list when there is no history", async () => {
    expect(await readHistory()).toEqual([]);
  });

  test("preserves mixed Redis visit order and prunes a deleted Bluesky post", async () => {
    const [asm] = await createPosts(1);
    const live = externalPost();
    const deleted = externalPost();
    await upsertExternalPostSnapshot(deleted);
    upstreamPosts = [live];

    await redis.zadd(
      historyKey(),
      3,
      `bsky:${live.id}`,
      2,
      `asm:${asm}`,
      1,
      `bsky:${deleted.id}`
    );
    const history = await readHistory();
    expect(history.map(({ id }) => id)).toEqual([live.id, asm]);
    expect(history[0]).toMatchObject({
      attachments: [{ id: "https://bsky.app/img/photo.jpg" }],
      external: { id: live.id },
    });
    await Promise.all(tasks.map((run) => run()));
    expect(await redis.zscore(historyKey(), `bsky:${deleted.id}`)).toBeNull();
    expect(
      await prisma.orm.public.ExternalPosts.where({ uri: deleted.id }).first()
    ).toMatchObject({ available: false });
  });

  test("recovers both Bluesky and ASM visits from PostgreSQL after a cache miss", async () => {
    const ids = await createPosts(1);
    await recordVisits(ids);
    const live = externalPost();
    upstreamPosts = [live];
    await recordExternalPostVisit(userId, live);

    const history = await readHistory();
    expect(history.map(({ id }) => id)).toEqual([live.id, ids[0]]);
    await Promise.all(tasks.map((run) => run()));
    expect(await redis.zrevrange(historyKey(), 0, -1)).toEqual([
      `bsky:${live.id}`,
      `asm:${ids[0]}`,
    ]);
  });
});
