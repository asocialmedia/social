import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import {
  closePrisma,
  prisma,
  redis,
  rankingAssignment,
  toPrismaDateTime,
} from "@asm/db";

// Service-backed coverage for GET for-you.
// Verify ranked and chronological pagination against stored follows and posts.
if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error(
    "Run for-you integration tests with bun run test --integration."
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
const { GET } = await import("./route");
const { networkFeedContext } =
  await import("@/lib/recommendations/network-context");

async function createUser(id: string): Promise<void> {
  await tables.Users.create({
    displayName: id,
    email: `${id}@example.test`,
    id,
    username: id,
  });
}

beforeEach(async () => {
  viewer = `foryou-${crypto.randomUUID()}`;
  fixtureViewer = viewer;
  author = `foryou-author-${crypto.randomUUID()}`;
  await Promise.all([createUser(viewer as string), createUser(author)]);
  await tables.Follows.create({
    followerId: viewer as string,
    followingId: author,
  });
  const post = await tables.Posts.create({
    content: "For you",
    userId: author,
  });
  postId = post.id;
});

afterEach(async () => {
  await tables.Posts.where({ userId: author }).deleteAndCount();
  await tables.Follows.where((row) =>
    row.followerId.in([fixtureViewer])
  ).deleteAndCount();
  await tables.Users.where((user) =>
    user.id.in([fixtureViewer, author])
  ).deleteAndCount();
});

afterAll(async () => {
  redis.disconnect();
  await closePrisma();
});

test("serves a public feed for a guest", async () => {
  viewer = null;
  const response = await GET(new Request("http://localhost/api/posts/for-you"));
  expect(response.status).toBe(200);
});

test("returns followed posts via real storage", async () => {
  const response = await GET(new Request("http://localhost/api/posts/for-you"));
  expect(response.status).toBe(200);
  const body = (await response.json()) as { posts: { id: string }[] };
  expect(body.posts.map((post) => post.id)).toContain(postId);
});

test("archive continuation excludes the viewer's posts and restarts after a vanished cursor", async () => {
  const self = await tables.Posts.create({
    content: "Viewer post",
    trendingScore: 999_999,
    userId: fixtureViewer,
  });
  try {
    const response = await GET(
      new Request(
        `http://localhost/api/posts/for-you?cursor=exp.${crypto.randomUUID()}`
      )
    );
    expect(response.status).toBe(200);
    const { posts } = await response.json();
    const ids = posts.map(({ id }: { id: string }) => id);
    expect(ids).toContain(postId);
    expect(ids).not.toContain(self.id);
  } finally {
    await tables.Posts.where({ id: self.id }).deleteAndCount();
  }
});

test("archive requests enforce the stored moderation flag", async () => {
  await tables.Posts.where({ id: postId }).updateFirst({ moderated: true });
  const response = await GET(
    new Request(
      `http://localhost/api/posts/for-you?excludeModerated=1&cursor=exp.${crypto.randomUUID()}`
    )
  );
  expect(response.status).toBe(200);
  const { posts } = await response.json();
  expect(posts.map(({ id }: { id: string }) => id)).not.toContain(postId);
});

test("continues a ranked page and fills its short final slice from the stored archive", async () => {
  const cutoff = Date.now() - 24 * 86_400_000;
  const [first, second, archived] = await tables.Posts.createAll([
    {
      aura: 2000,
      content: "Rank first",
      createdAt: toPrismaDateTime(new Date(cutoff - 60_000)),
      userId: author,
    },
    {
      aura: 1000,
      content: "Rank second",
      createdAt: toPrismaDateTime(new Date(cutoff - 120_000)),
      userId: author,
    },
    {
      content: "Archive",
      createdAt: toPrismaDateTime(new Date(cutoff - 86_400_000 * 45)),
      userId: author,
    },
  ]);
  if (!first || !second || !archived) {
    throw new Error("Missing archive fixtures");
  }
  const context = await networkFeedContext(fixtureViewer);
  const { variant } = rankingAssignment(fixtureViewer);
  const scope = `${context.selected.id}:${context.revision}`;
  const key = `rec:fyp:v3:${variant}:${fixtureViewer}:post:${cutoff}:false:true:true:${scope}`;
  await redis.set(
    key,
    JSON.stringify({ anchor: second.id, ids: [first.id, second.id] }),
    "EX",
    60
  );
  try {
    const base = "http://localhost/api/posts/for-you";
    const response = await GET(
      new Request(`${base}?take=1&cursor=fyp.post.0.${cutoff}`)
    );
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.posts.map(({ id }: { id: string }) => id)).toEqual([first.id]);
    expect(body.nextCursor).toBe(`fyp.post.1.${cutoff}`);
    const continued = await GET(
      new Request(`${base}?take=2&cursor=${body.nextCursor}`)
    );
    const next = await continued.json();
    expect(continued.status).toBe(200);
    expect(next.posts.map(({ id }: { id: string }) => id)).toEqual([
      second.id,
      archived.id,
    ]);
  } finally {
    await redis.del(key);
  }
});
