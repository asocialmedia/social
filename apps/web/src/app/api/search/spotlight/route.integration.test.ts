import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";
import { createHash } from "node:crypto";

import { closePrisma, prisma, rawExecute, redis } from "@asm/db";

import { disposableUsers } from "@/lib/test-support/disposable-users";

import hidePosts from "./test-sql/hide-posts.sql" with { type: "text" };
import restorePosts from "./test-sql/restore-posts.sql" with { type: "text" };

const users = disposableUsers("Spotlight search tests");
const tables = prisma.orm.public;
const cleanupKeys = new Set<string>();
let query: string;
let author: string;
let viewer: string | null;
let community: string | null;

mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => (viewer ? { user: { id: viewer } } : null),
}));
mock.module("next/server", () => ({ connection: () => Promise.resolve() }));
const { GET } = await import("./route");

beforeEach(async () => {
  [author, viewer] = await Promise.all([users.create(), users.create()]);
  query = `spotlight-${crypto.randomUUID()}`;
  community = null;
});
afterEach(async () => {
  if (community) {
    await tables.Communities.where({ id: community }).deleteAndCount();
  }
  if (cleanupKeys.size > 0) {
    await redis.del(...cleanupKeys);
    cleanupKeys.clear();
  }
  await users.clean();
});
afterAll(async () => {
  redis.disconnect();
  await closePrisma();
});

function search(value = query, cookie?: string, kind = "all") {
  const url = new URL("http://localhost/api/search/spotlight");
  url.searchParams.set("q", value);
  url.searchParams.set("kind", kind);
  const hash = createHash("sha256")
    .update(JSON.stringify([value.toLowerCase().trim(), kind, 6, true]))
    .digest("hex");
  cleanupKeys.add(`asm:search:native:v3:{${hash}}:result`);
  return GET(new Request(url, { headers: cookie ? { cookie } : {} }));
}

test("serves 1000 concurrent searches and caches the shared normalized result in Redis", async () => {
  await tables.Users.where({ id: author }).updateFirst({ displayName: query });
  const post = await tables.Posts.create({ content: query, userId: author });
  ({ id: community } = await tables.Communities.create({
    description: query,
    name: query,
    ownerId: author,
    slug: query,
  }));
  const responses = await Promise.all(
    Array.from({ length: 1000 }, () => search())
  );
  expect(responses.every(({ status }) => status === 200)).toBe(true);
  const pages = await Promise.all(responses.map((response) => response.json()));
  expect(pages[0]).toMatchObject({
    communities: [{ id: community }],
    posts: [{ id: post.id }],
    users: [{ id: author }],
  });
  expect(new Set(pages.map((page) => JSON.stringify(page))).size).toBe(1);
  const [cacheKey] = cleanupKeys;
  expect(await redis.pttl(cacheKey)).toBeGreaterThan(0);

  await tables.Posts.where({ id: post.id }).updateFirst({
    content: "No longer matches",
  });
  const hit = await search(query.toUpperCase());
  expect(await hit.json()).toEqual(pages[0]);
  const refresh = await search(query, undefined, "post");
  expect(await refresh.json()).toMatchObject({ posts: [] });
});

test("a PostgreSQL query error returns retryable 503 and does not cache the failure", async () => {
  await rawExecute(hidePosts);
  try {
    const failure = await search(query, undefined, "post");
    expect(failure.status).toBe(503);
    expect(failure.headers.get("retry-after")).toBe("1");
    expect(await failure.json()).toEqual({
      error: "Search is temporarily unavailable.",
    });
  } finally {
    await rawExecute(restorePosts);
  }
  const post = await tables.Posts.create({ content: query, userId: author });
  const response = await search(query, undefined, "post");
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ posts: [{ id: post.id }] });
});

test("the guest search quota returns 429 after 24 requests with the same cookie", async () => {
  viewer = null;
  const initial = await search();
  expect(initial.status).toBe(200);
  const cookie = initial.headers.get("set-cookie")?.split(";")[0];
  const identity = cookie?.split("=")[1]?.split(".")[0];
  if (!cookie || !identity) {
    throw new Error("Guest budget did not issue a cookie");
  }
  const key = `ratelimit:search:{${identity}}:burst`;
  cleanupKeys.add(key);
  cleanupKeys.add(`ratelimit:search:{${identity}}:minute`);
  const batch = await Promise.all(
    Array.from({ length: 24 }, () => search(query, cookie))
  );
  expect(batch.filter(({ status }) => status === 200)).toHaveLength(23);
  const denied = batch.filter(({ status }) => status === 429);
  expect(denied).toHaveLength(1);
  expect(Number(denied[0]?.headers.get("retry-after"))).toBeGreaterThan(0);
  expect(await redis.zcard(key)).toBe(24);
});
