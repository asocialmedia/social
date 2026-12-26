import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import { closePrisma, prisma, redis } from "@asm/db";
import {
  decodeTrendingCursor,
  publishTrendingSnapshot,
  TRENDING_SNAPSHOT_GEN_KEY,
  TRENDING_SNAPSHOT_KEY_PREFIX,
} from "@asm/db/recommendation/trending-snapshot";

// Service-backed coverage for GET posts trending.
// Verify stored rankings and failure recovery against Redis and PostgreSQL.
if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error(
    "Run posts trending integration tests with bun run test --integration."
  );
}

const tables = prisma.orm.public;
let viewer: string | null;
let author: string;
let postId: string;

mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => (viewer ? { user: { id: viewer } } : null),
}));
const { GET } = await import("./route");

async function createUser(id: string): Promise<void> {
  await tables.Users.create({
    displayName: id,
    email: `${id}@example.test`,
    id,
    username: id,
  });
}

beforeEach(async () => {
  viewer = null;
  author = `trending-author-${crypto.randomUUID()}`;
  await createUser(author);
  const post = await tables.Posts.create({
    content: "Trending",
    trendingScore: 9999,
    userId: author,
  });
  postId = post.id;
  await tables.Comments.create({
    content: "A reaction",
    postId,
    userId: author,
  });
});

afterEach(async () => {
  await tables.Posts.where({ userId: author }).deleteAndCount();
  await tables.Users.where({ id: author }).deleteAndCount();
});

afterAll(async () => {
  redis.disconnect();
  await closePrisma();
});

test("serves a live trending page from real storage", async () => {
  const response = await GET(
    new Request("http://localhost/api/posts/trending")
  );
  expect(response.status).toBe(200);
  const body = (await response.json()) as { posts: { id: string }[] };
  expect(body.posts.map((post) => post.id)).toContain(postId);
});

test("published ranking pins a Redis generation and filters missing and moderated posts", async () => {
  const keys = [
    TRENDING_SNAPSHOT_GEN_KEY,
    ...["a", "b"].map(
      (generation) => TRENDING_SNAPSHOT_KEY_PREFIX + generation
    ),
  ];
  const backups = await Promise.all(keys.map((key) => redis.dumpBuffer(key)));
  try {
    const candidates = await tables.Posts.createAll(
      Array.from({ length: 24 }, (_, index) => ({
        content: `Trending fixture ${index}`,
        userId: author,
      }))
    );
    await tables.Comments.createAll(
      candidates.slice(2).map(({ id }) => ({
        content: "Fixture engagement",
        postId: id,
        userId: author,
      }))
    );
    await publishTrendingSnapshot(
      candidates.map(({ id }, index) => ({ id, score: 500 - index }))
    );
    await tables.Posts.where({ id: candidates[0]?.id }).deleteAndCount();
    await tables.Posts.where({ id: candidates[1]?.id }).updateFirst({
      moderated: true,
    });
    const first = await GET(
      new Request("http://localhost/api/posts/trending?excludeModerated=1")
    );
    expect(first.status).toBe(200);
    const { posts, nextCursor } = await first.json();
    expect(posts.map(({ id }: { id: string }) => id)).toEqual(
      candidates.slice(2, 22).map(({ id }) => id)
    );
    expect(decodeTrendingCursor(nextCursor)?.generation).toBe(
      await redis.get(TRENDING_SNAPSHOT_GEN_KEY)
    );
    await tables.Users.where({ id: author }).updateFirst({ banned: true });
    const hidden = await GET(
      new Request("http://localhost/api/posts/trending?excludeModerated=1")
    );
    expect(hidden.status).toBe(200);
    const hiddenPage = await hidden.json();
    expect(hiddenPage.posts).toEqual([]);
    await tables.Users.where({ id: author }).updateFirst({ banned: false });
    await publishTrendingSnapshot([{ id: postId, score: 900 }]);
    const next = await GET(
      new Request(
        `http://localhost/api/posts/trending?excludeModerated=1&cursor=${encodeURIComponent(nextCursor)}`
      )
    );
    expect(next.status).toBe(200);
    const page = await next.json();
    expect(page.posts.map(({ id }: { id: string }) => id)).toEqual(
      candidates.slice(22).map(({ id }) => id)
    );
  } finally {
    await redis.del(...keys);
    await Promise.all(
      keys.map((key, index) => {
        const saved = backups[index];
        return saved ? redis.restore(key, 900_000, saved) : Promise.resolve();
      })
    );
  }
});

test("live ranking leaves a high scoring post without engagement out of the active results", async () => {
  const quiet = await tables.Posts.create({
    content: "No engagement",
    trendingScore: 1_000_000,
    userId: author,
  });
  const response = await GET(
    new Request("http://localhost/api/posts/trending")
  );
  expect(response.status).toBe(200);
  const { posts } = await response.json();
  expect(posts.map(({ id }: { id: string }) => id)).not.toContain(quiet.id);
});

test("a Redis snapshot command error falls back to live ranking and resumes after the anchor", async () => {
  const generation = "a";
  const snapshotKey = TRENDING_SNAPSHOT_KEY_PREFIX + generation;
  const keys = [TRENDING_SNAPSHOT_GEN_KEY, snapshotKey];
  const backups = await Promise.all(keys.map((key) => redis.dumpBuffer(key)));
  try {
    const candidates = await tables.Posts.createAll(
      Array.from({ length: 22 }, (_, index) => ({
        content: `Live fallback ${index}`,
        moderated: index === 0,
        trendingScore: 100_000 - index * 500,
        userId: author,
      }))
    );
    await tables.Comments.createAll(
      candidates.map(({ id }) => ({
        content: "Engagement",
        postId: id,
        userId: author,
      }))
    );
    await redis.mset(
      TRENDING_SNAPSHOT_GEN_KEY,
      generation,
      snapshotKey,
      "wrong-type"
    );
    const first = await GET(new Request("http://localhost/api/posts/trending"));
    expect(first.status).toBe(200);
    expect(first.headers.get("cache-control")).toContain("no-store");
    const firstPage = await first.json();
    expect(firstPage.posts.map(({ id }: { id: string }) => id)).toEqual(
      candidates.slice(0, 20).map(({ id }) => id)
    );
    expect(firstPage.nextCursor).toBe(candidates.at(19)?.id);
    const next = await GET(
      new Request(
        `http://localhost/api/posts/trending?cursor=exp.${firstPage.nextCursor}`
      )
    );
    const nextPage = await next.json();
    expect(next.status).toBe(200);
    expect(
      nextPage.posts.slice(0, 2).map(({ id }: { id: string }) => id)
    ).toEqual(candidates.slice(20).map(({ id }) => id));
    const restarted = await GET(
      new Request(
        `http://localhost/api/posts/trending?excludeModerated=1&cursor=${crypto.randomUUID()}`
      )
    );
    const restartedPage = await restarted.json();
    expect(restarted.status).toBe(200);
    expect(restartedPage.posts.map(({ id }: { id: string }) => id)).toEqual(
      candidates.slice(1, 21).map(({ id }) => id)
    );
  } finally {
    await redis.del(...keys);
    await Promise.all(
      keys.map((key, index) => {
        const saved = backups[index];
        return saved ? redis.restore(key, 900_000, saved) : Promise.resolve();
      })
    );
  }
});
