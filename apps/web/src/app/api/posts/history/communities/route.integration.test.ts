import { afterAll, expect, mock, test } from "bun:test";

import { closePrisma, prisma, redis } from "@asm/db";

import { disposableUsers } from "@/lib/test-support/disposable-users";

const users = disposableUsers("Recent community posts");
const tables = prisma.orm.public;
const communities: string[] = [];
let viewer: string | null = null;
mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => (viewer ? { user: { id: viewer } } : null),
}));
const { GET } = await import("./route");

afterAll(async () => {
  try {
    if (communities.length) {
      await tables.Communities.where((row) =>
        row.id.in(communities)
      ).deleteAndCount();
    }
    await users.clean();
  } finally {
    redis.disconnect();
    await closePrisma();
  }
});

function read(...ids: string[]) {
  const url = new URL("http://localhost/api/posts/history/communities");
  for (const id of ids) {
    url.searchParams.append("postId", id);
  }
  return GET(new Request(url));
}

test("requires a signed-in reader and accepts at most one trail of post IDs", async () => {
  viewer = null;
  const guest = await read("post");
  expect(guest.status).toBe(401);
  viewer = await users.create();
  const empty = await read();
  expect(empty.status).toBe(400);
  const excessive = await read(...Array.from({ length: 13 }, () => "post"));
  expect(excessive.status).toBe(400);
});

test("history rechecks membership, community maturity, moderation and removal on each read", async () => {
  viewer = await users.create();
  const ownerId = await users.create();
  const slug = `history-${crypto.randomUUID()}`;
  const community = await tables.Communities.create({
    _type: "PRIVATE",
    description: "Private fixture",
    name: "History fixture",
    ownerId,
    slug,
  });
  communities.push(community.id);
  const post = await tables.Posts.create({
    communityId: community.id,
    content: "Private discussion",
    userId: ownerId,
  });
  const posts = tables.Posts.where({ id: post.id });
  const membership = await tables.CommunityMembers.create({
    communityId: community.id,
    role: "PARTICIPANT",
    status: "ACTIVE",
    userId: viewer,
  });
  const response = await read(post.id);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(await response.json()).toEqual({
    viewer,
    posts: [{ id: post.id, slug, title: "Private discussion" }],
  });
  const hidden = async () => {
    const latest = await read(post.id);
    expect(await latest.json()).toEqual({ viewer, posts: [] });
  };
  await tables.Communities.where({ id: community.id }).updateFirst({
    mature: true,
  });
  await hidden();
  await tables.Communities.where({ id: community.id }).updateFirst({
    mature: false,
  });
  await posts.updateFirst({ moderated: true });
  await hidden();
  await posts.updateFirst({ moderated: false, explicitContent: true });
  await hidden();
  await posts.updateFirst({ explicitContent: false });
  await tables.CommunityMembers.where({ id: membership.id }).deleteAndCount();
  await hidden();
  await tables.Communities.where({ id: community.id }).updateFirst({
    _type: "PUBLIC",
  });
  await posts.deleteAndCount();
  await hidden();
});
