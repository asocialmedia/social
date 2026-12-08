import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import { closePrisma, prisma } from "@asm/db";

import { disposableUsers } from "@/lib/test-support/disposable-users";

const users = disposableUsers("Profile media tests");
const tables = prisma.orm.public;
let viewer: string | null;
let member: string;
let owner: string;
let communityId: string;
mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => (viewer ? { user: { id: viewer } } : null),
}));
const { GET } = await import("./route");

beforeEach(async () => {
  const [author, reader, stranger] = await Promise.all([
    users.create(),
    users.create(),
    users.create(),
  ]);
  owner = author;
  member = reader;
  viewer = stranger;
  ({ id: communityId } = await tables.Communities.create({
    _type: "PRIVATE",
    description: "Private media fixture",
    name: "Private media fixture",
    ownerId: owner,
    slug: `private-${owner}`,
  }));
  await tables.CommunityMembers.create({
    communityId,
    role: "MEMBER",
    status: "ACTIVE",
    userId: member,
  });
});
afterEach(async () => {
  await tables.Communities.where({ id: communityId }).deleteAndCount();
  await users.clean();
});
afterAll(closePrisma);

const list = () =>
  GET(new Request("http://localhost/api/users/profile/media"), {
    params: Promise.resolve({ userId: owner }),
  });

test("requires authentication to read profile media", async () => {
  viewer = null;
  const response = await list();
  expect(response.status).toBe(401);
});

test("joins media to the requested author and applies private-community membership for the viewer", async () => {
  const [publicPost, privatePost, unrelated] = await tables.Posts.createAll([
    { content: "Public", userId: owner },
    { communityId, content: "Private", userId: owner },
    { content: "Other author", userId: member },
  ]);
  const [visible, restricted] = await tables.PostMedia.createAll([
    {
      _type: "IMAGE",
      postId: publicPost.id,
      status: "READY",
      url: "",
      userId: owner,
    },
    {
      _type: "VIDEO",
      postId: privatePost.id,
      status: "READY",
      url: "",
      userId: owner,
    },
    {
      _type: "AUDIO",
      postId: unrelated.id,
      status: "READY",
      url: "",
      userId: member,
    },
  ]);
  const outsider = await list();
  expect(outsider.status).toBe(200);
  expect(await outsider.json()).toEqual({
    media: [expect.objectContaining({ id: visible.id, type: "IMAGE" })],
    nextCursor: null,
  });
  viewer = member;
  const insider = await list();
  expect(insider.status).toBe(200);
  const page = await insider.json();
  expect(page).toEqual({
    media: expect.arrayContaining([
      expect.objectContaining({ id: visible.id, type: "IMAGE" }),
      expect.objectContaining({ id: restricted.id, type: "VIDEO" }),
    ]),
    nextCursor: null,
  });
  expect(page.media).toHaveLength(2);
});
