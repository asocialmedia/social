import {
  afterAll,
  afterEach,
  beforeEach,
  expect,
  mock,
  spyOn,
  test,
} from "bun:test";

import { closePrisma, postViewsCache, prisma, redis } from "@asm/db";

import { disposableUsers } from "@/lib/test-support/disposable-users";

const users = disposableUsers("View batch tests");
let viewer: string;
let author: string;
const session = mock(() => ({ user: { id: viewer } }));
mock.module("@/lib/auth/session", () => ({ getSessionFromApi: session }));
const { POST } = await import("./route");
const url = "http://localhost/api/views/batch";
const posts = prisma.orm.public.Posts;
const create = (viewCount: number, userId = author) =>
  posts.create({ content: "View fixture", userId, viewCount });
const view = (...postIds: string[]) =>
  POST(new Request(url, { body: JSON.stringify({ postIds }), method: "POST" }));

beforeEach(async () => {
  [viewer, author] = await Promise.all([users.create(), users.create()]);
  session.mockClear();
});
afterEach(users.clean);
afterAll(async () => {
  redis.disconnect();
  await closePrisma();
});

test("adds real Redis deltas to persisted totals and deduplicates views per viewer", async () => {
  const [first, second] = await Promise.all([create(100), create(5)]);
  const response = await view(first.id, second.id, first.id);
  expect(response.status).toBe(200);
  const expected = {
    results: { [first.id]: 101, [second.id]: 6 },
    success: true,
  };
  expect(await response.json()).toEqual(expected);
  expect(await postViewsCache.getViews(first.id)).toBe(1);
  expect(await postViewsCache.getViews(second.id)).toBe(1);
  const repeated = await view(second.id, first.id);
  expect(await repeated.json()).toEqual(expected);
});

test("loads persisted counts before incrementing the Redis delta", async () => {
  const post = await create(100);
  const increment = postViewsCache.incrementView;
  const flush = spyOn(postViewsCache, "incrementView").mockImplementation(
    async (...args) => {
      await posts.where({ id: post.id }).update({ viewCount: 120 });
      return increment(...args);
    }
  );
  try {
    const response = await view(post.id);
    expect(await response.json()).toEqual({
      results: { [post.id]: 101 },
      success: true,
    });
    expect(await posts.first({ id: post.id })).toMatchObject({
      viewCount: 120,
    });
  } finally {
    flush.mockRestore();
  }
});

test("malformed and interrupted bodies return before session lookup", async () => {
  const malformed = await POST(new Request(url, { body: "{", method: "POST" }));
  const interrupted = await POST(
    new Request(url, {
      body: new ReadableStream({
        start(controller) {
          controller.error(
            Object.assign(new Error("aborted"), { code: "ECONNRESET" })
          );
        },
      }),
      method: "POST",
    })
  );
  expect(malformed.status).toBe(400);
  expect(interrupted.status).toBe(499);
  expect(session).not.toHaveBeenCalled();
});

test("unknown posts have zero persisted views", async () => {
  const missing = crypto.randomUUID();
  const response = await view(missing);
  expect(await response.json()).toEqual({
    results: { [missing]: 1 },
    success: true,
  });
});

test("a full Redis rate-limit window returns 429 before incrementing views", async () => {
  const post = await create(5);
  const window = Math.floor(Date.now() / 60_000);
  await redis.set(`ratelimit:views-batch:${viewer}:${window}`, 60, "EX", 60);
  const response = await view(post.id);
  expect(response.status).toBe(429);
  expect(Number(response.headers.get("retry-after"))).toBeGreaterThan(0);
  expect(await postViewsCache.getViews(post.id)).toBe(0);
});

test("self-views return persisted counts without incrementing Redis", async () => {
  const post = await create(42, viewer);
  const response = await view(post.id);
  expect(await response.json()).toEqual({
    results: { [post.id]: 42 },
    success: true,
  });
  expect(await postViewsCache.getViews(post.id)).toBe(0);
});
