import { afterAll, expect, mock, test } from "bun:test";

import { closePrisma, postViewsCache, prisma, redis } from "@asm/db";

import { disposableUsers } from "@/lib/test-support/disposable-users";

const users = disposableUsers("Community posts tests");
const tables = prisma.orm.public;
const communities: string[] = [];
let viewer: string | null = null;

mock.module("@/lib/auth/session", () => ({
  getSessionCheckFromApi: () => ({
    result: viewer ? { user: { id: viewer } } : null,
  }),
}));
const { GET } = await import("./route");

afterAll(async () => {
  try {
    await tables.Communities.where((row) =>
      row.id.in(communities)
    ).deleteAndCount();
    await users.clean();
  } finally {
    redis.disconnect();
    await closePrisma();
  }
});

function read(slug: string) {
  return GET(new Request(`http://localhost/api/communities/${slug}/posts`), {
    params: Promise.resolve({ slug }),
  });
}

async function seed(type: "PRIVATE" | "PUBLIC") {
  const ownerId = await users.create();
  const slug = `feed-${crypto.randomUUID()}`;
  const community = await tables.Communities.create({
    _type: type,
    description: "Feed fixture",
    name: "Feed fixture",
    ownerId,
    slug,
  });
  communities.push(community.id);
  const post = await tables.Posts.create({
    communityId: community.id,
    content: "Community post fixture",
    userId: ownerId,
    viewCount: 7,
  });
  await tables.Posts.create({
    communityId: community.id,
    content: "Order in bulk! DM us for pricing",
    userId: ownerId,
  });
  await postViewsCache.incrementView(post.id);
  return { id: community.id, postId: post.id, slug };
}

test("guest and pending accounts cannot read private posts, while approved members can", async () => {
  const fixture = await seed("PRIVATE");
  const guest = await read(fixture.slug);
  expect(guest.status).toBe(404);

  viewer = await users.create();
  const membership = await tables.CommunityMembers.create({
    communityId: fixture.id,
    role: "PARTICIPANT",
    status: "PENDING",
    userId: viewer,
  });
  const pending = await read(fixture.slug);
  expect(pending.status).toBe(404);
  await tables.CommunityMembers.where({ id: membership.id }).updateFirst({
    status: "ACTIVE",
  });
  try {
    const approved = await read(fixture.slug);
    expect(approved.status).toBe(200);
    expect(approved.headers.get("cache-control")).toBe("private, no-cache");
    expect(await approved.json()).toEqual({
      nextCursor: null,
      posts: [expect.objectContaining({ id: fixture.postId, viewCount: 8 })],
    });
  } finally {
    viewer = null;
  }
});

test("guests can read a public community and missing slugs return 404", async () => {
  const fixture = await seed("PUBLIC");
  const response = await read(fixture.slug);
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toContain("public");
  expect(await response.json()).toEqual({
    nextCursor: null,
    posts: [expect.objectContaining({ id: fixture.postId, viewCount: 8 })],
  });
  const missing = await read(`missing-${crypto.randomUUID()}`);
  expect(missing.status).toBe(404);
});
