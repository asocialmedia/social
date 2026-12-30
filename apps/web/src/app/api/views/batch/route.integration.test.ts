import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import {
  closePrisma,
  POST_VIEWS_KEY_PREFIX,
  postViewsCache,
  prisma,
  redis,
} from "@asm/db";

import { disposableUsers } from "@/lib/test-support/disposable-users";

const users = disposableUsers("View batch tests");
let viewer: string;
let author: string;
const session = mock<() => { user: { id: string } } | null>(() => ({
  user: { id: viewer },
}));
mock.module("@/lib/auth/session", () => ({ getSessionFromApi: session }));
const { POST } = await import("./route");
const { POST: incrementSingleView } =
  await import("../../posts/[postId]/views/route");
const url = "http://localhost/api/views/batch";
const posts = prisma.orm.public.Posts;
const create = (viewCount: number, userId = author) =>
  posts.create({ content: "View fixture", userId, viewCount });
const view = (...postIds: string[]) =>
  POST(new Request(url, { body: JSON.stringify({ postIds }), method: "POST" }));
const singleView = (postId: string) =>
  incrementSingleView(
    new Request(`http://localhost/api/posts/${postId}/views`, {
      method: "POST",
    }),
    {
      params: Promise.resolve({ postId }),
    }
  );

beforeEach(async () => {
  [viewer, author] = await Promise.all([users.create(), users.create()]);
  session.mockClear();
});
afterEach(users.clean);
afterAll(async () => {
  redis.disconnect();
  await closePrisma();
});

test("persists views and deduplicates views per viewer", async () => {
  const [first, second] = await Promise.all([create(100), create(5)]);
  const response = await view(first.id, second.id, first.id);
  expect(response.status).toBe(200);
  const expected = {
    results: { [first.id]: 101, [second.id]: 6 },
    success: true,
  };
  expect(await response.json()).toEqual(expected);
  expect(await posts.first({ id: first.id })).toMatchObject({ viewCount: 101 });
  expect(await posts.first({ id: second.id })).toMatchObject({ viewCount: 6 });
  const repeated = await view(second.id, first.id);
  expect(await repeated.json()).toEqual(expected);
});

test("returns the persisted count without adding a pending legacy delta", async () => {
  const post = await create(100);
  const key = `${POST_VIEWS_KEY_PREFIX}${post.id}`;
  await redis.set(key, 20, "EX", 60);
  const response = await view(post.id);
  expect(await response.json()).toEqual({
    results: { [post.id]: 101 },
    success: true,
  });
  expect(await posts.first({ id: post.id })).toMatchObject({ viewCount: 101 });
  await redis.del(key);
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

test("unavailable posts are omitted and leave Redis untouched", async () => {
  const missing = crypto.randomUUID();
  const response = await view(missing);
  expect(await response.json()).toEqual({
    results: {},
    success: true,
  });
  const singleResponse = await singleView(missing);
  expect(singleResponse.status).toBe(404);
  expect(await postViewsCache.isInViewSet(missing)).toBe(false);
});

test("a full Redis rate-limit window returns 429 before incrementing views", async () => {
  const post = await create(5);
  const window = Math.floor(Date.now() / 60_000);
  await redis.set(`ratelimit:views-batch:${viewer}:${window}`, 60, "EX", 60);
  const response = await view(post.id);
  expect(response.status).toBe(429);
  expect(Number(response.headers.get("retry-after"))).toBeGreaterThan(0);
  const singleResponse = await singleView(post.id);
  expect(singleResponse.status).toBe(429);
  expect(await postViewsCache.getViews(post.id)).toBe(0);
});

test("self-views return persisted counts without incrementing Redis", async () => {
  const post = await create(42, viewer);
  const response = await view(post.id);
  expect(await response.json()).toEqual({
    results: { [post.id]: 42 },
    success: true,
  });
  const singleResponse = await singleView(post.id);
  expect(singleResponse.status).toBe(200);
  expect(await postViewsCache.getViews(post.id)).toBe(0);
});

test("a failed rate-limit command refuses view writes", async () => {
  const post = await create(5);
  const window = Math.floor(Date.now() / 60_000);
  const key = `ratelimit:views-batch:${viewer}:${window}`;
  await redis.set(key, "invalid-counter", "EX", 60);
  const response = await view(post.id);
  expect(response.status).toBe(503);
  expect(await posts.first({ id: post.id })).toMatchObject({ viewCount: 5 });
  await redis.del(key);
});

test("guest requests do not contribute to a post's views", async () => {
  const post = await create(42);
  session.mockReturnValueOnce(null).mockReturnValueOnce(null);
  const response = await view(post.id);
  expect(await response.json()).toEqual({
    results: {},
    success: true,
  });
  const singleResponse = await singleView(post.id);
  expect(singleResponse.status).toBe(401);
  expect(await postViewsCache.isInViewSet(post.id)).toBe(false);
});

test("concurrent requests share a rolling daily view claim across both routes", async () => {
  const post = await create(0);
  const responses = await Promise.all([view(post.id), singleView(post.id)]);
  expect(responses.map((response) => response.status)).toEqual([200, 200]);
  expect(await posts.first({ id: post.id })).toMatchObject({ viewCount: 1 });
  expect(
    await prisma.orm.public.PostViewReaders.where({ postId: post.id }).all()
  ).toHaveLength(1);
});

test("moderated posts do not accept views", async () => {
  const post = await create(42);
  await posts.where({ id: post.id }).updateFirst({ moderated: true });
  const response = await view(post.id);
  expect(await response.json()).toEqual({
    results: {},
    success: true,
  });
  const singleResponse = await singleView(post.id);
  expect(singleResponse.status).toBe(404);
  expect(await postViewsCache.isInViewSet(post.id)).toBe(false);
});

test("a queued view for an earlier session cannot count toward the current reader", async () => {
  const post = await create(4);
  const response = await POST(
    new Request(url, {
      body: JSON.stringify({ postIds: [post.id], viewerId: author }),
      method: "POST",
    })
  );
  expect(await response.json()).toEqual({ results: {}, success: true });
  expect(await posts.first({ id: post.id })).toMatchObject({ viewCount: 4 });
});

test("a temporary session loss leaves an identified view retryable", async () => {
  const post = await create(1);
  const send = () =>
    POST(
      new Request(url, {
        body: JSON.stringify({ postIds: [post.id], viewerId: viewer }),
        method: "POST",
      })
    );
  session.mockReturnValueOnce(null);
  const deferred = await send();
  const delivered = await send();
  const replay = await send();
  expect(deferred.status).toBe(401);
  expect(delivered.status).toBe(200);
  expect(replay.status).toBe(200);
  expect(await posts.first({ id: post.id })).toMatchObject({ viewCount: 2 });
});

test("web and native share one claim and explicitly retire unavailable rows", async () => {
  const post = await create(1);
  const hidden = await create(9);
  await posts.where({ id: hidden.id }).updateFirst({ moderated: true });
  const send = (client: string) =>
    POST(
      new Request(url, {
        method: "POST",
        body: JSON.stringify({
          client,
          viewerId: viewer,
          postIds: [post.id, hidden.id, post.id],
        }),
      })
    );
  const responses = await Promise.all([send("native"), send("web")]);
  for (const result of await Promise.all(
    responses.map((response) => response.json())
  )) {
    expect(result).toEqual({
      success: true,
      results: { [post.id]: 2 },
      unavailableIds: [hidden.id],
    });
  }
  expect(await posts.first({ id: post.id })).toMatchObject({ viewCount: 2 });
});
