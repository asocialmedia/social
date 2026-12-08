import { afterAll, beforeAll, expect, mock, test } from "bun:test";

import { closePrisma, prisma, redis, toPrismaDateTime } from "@asm/db";

import { disposableUsers } from "@/lib/test-support/disposable-users";

const users = disposableUsers("Profile post tests");
const tables = prisma.orm.public;
let viewer: string | null = null;
let reader: string;
let profile: string;
let regular: string;
let response: string;
let gust: string;
let moderated: string;
let moderatedGust: string;

mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => (viewer ? { user: { id: viewer } } : null),
}));
const { GET } = await import("./route");

beforeAll(async () => {
  [profile, reader] = await Promise.all([users.create(), users.create()]);
  const seed = (content: string, offset: number) => ({
    content,
    createdAt: toPrismaDateTime(new Date(Date.UTC(2026, 0, 1, 0, 0, offset))),
    userId: profile,
  });
  ({ id: regular } = await tables.Posts.create(seed("Regular post", 1)));
  const posts = await tables.Posts.createAll([
    { ...seed("Response", 2), parentPostId: regular, rootPostId: regular },
    { ...seed("Gust", 3), isGust: true },
    { ...seed("Moderated post", 4), moderated: true },
    { ...seed("Moderated Gust", 5), isGust: true, moderated: true },
    { ...seed("Explicit post", 6), explicitContent: true },
    { ...seed("Other author", 7), userId: reader },
  ]);
  [response, gust, moderated, moderatedGust] = posts.map(({ id }) => id);
  await tables.PostMedia.createAll(
    [regular, moderated].map((postId) => ({
      _type: "IMAGE",
      postId,
      status: "READY",
      url: "",
      userId: profile,
    }))
  );
});
afterAll(async () => {
  try {
    await users.clean();
  } finally {
    redis.disconnect();
    await closePrisma();
  }
});

function list(filter?: string, excludeModerated = false) {
  const url = new URL("http://localhost/api/users/profile/posts");
  if (filter) {
    url.searchParams.set("filter", filter);
  }
  if (excludeModerated) {
    url.searchParams.set("excludeModerated", "1");
  }
  return GET(new Request(url), {
    params: Promise.resolve({ userId: profile }),
  });
}

async function ids(filter?: string, excludeModerated = false) {
  const result = await list(filter, excludeModerated);
  expect(result.status).toBe(200);
  const body = await result.json();
  expect(body.nextCursor).toBeNull();
  return body.posts.map((post: { id: string }) => post.id);
}

test("the public profile returns regular posts and responses, plus separate Gust and media filters", async () => {
  viewer = null;
  expect(await ids()).toEqual([moderated, response, regular]);
  expect(await ids("gusts")).toEqual([moderatedGust, gust]);
  expect(await ids("media")).toEqual([moderated, regular]);
});

test("a signed-in reader can exclude moderated posts across every feed filter", async () => {
  viewer = reader;
  expect(await ids(undefined, true)).toEqual([response, regular]);
  expect(await ids("gusts", true)).toEqual([gust]);
  expect(await ids("media", true)).toEqual([regular]);
});
