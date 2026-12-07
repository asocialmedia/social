import { afterAll, beforeAll, expect, test } from "bun:test";

import prisma, { closePrisma, toPrismaDateTime } from "./prisma";
import { searchCommunitiesForSearch, searchPosts, searchUsers } from "./search";

const keyword = `search-${crypto.randomUUID()}`;
const firstUser = crypto.randomUUID();
const secondUser = crypto.randomUUID();
const primaryCommunity = crypto.randomUUID();
const secondaryCommunity = crypto.randomUUID();
const postId = crypto.randomUUID();
const mediaId = crypto.randomUUID();
const createdAt = new Date("2026-09-20T12:00:00.000Z");

beforeAll(async () => {
  await prisma.orm.public.Users.createAll([
    {
      aura: 15,
      displayName: keyword,
      id: firstUser,
      username: `${keyword}-alice`,
    },
    {
      aura: 5,
      displayName: keyword,
      id: secondUser,
      username: `${keyword}-bob`,
    },
  ]);
  await prisma.orm.public.Communities.createAll([
    {
      description: "Search fixture",
      id: primaryCommunity,
      name: keyword,
      ownerId: firstUser,
      slug: `${keyword}-first`,
    },
    {
      description: "Search fixture",
      id: secondaryCommunity,
      name: keyword,
      ownerId: secondUser,
      slug: `${keyword}-second`,
    },
  ]);
  await prisma.orm.public.CommunityMembers.createAll([
    { communityId: primaryCommunity, status: "ACTIVE", userId: firstUser },
    { communityId: primaryCommunity, status: "ACTIVE", userId: secondUser },
    { communityId: secondaryCommunity, status: "ACTIVE", userId: secondUser },
  ]);
  await prisma.orm.public.Posts.create({
    communityId: primaryCommunity,
    content: keyword,
    createdAt: toPrismaDateTime(createdAt),
    id: postId,
    userId: firstUser,
  });
  await prisma.orm.public.PostMedia.create({
    _type: "IMAGE",
    id: mediaId,
    key: `${mediaId}.jpg`,
    mimeType: "image/jpeg",
    postId,
    size: 1,
    status: "READY",
    thumbnailKey: "thumb",
    url: "https://example.test/fixture.jpg",
    userId: firstUser,
  });
});

afterAll(async () => {
  try {
    await prisma.orm.public.Users.where((user) =>
      user.id.in([firstUser, secondUser])
    ).deleteAndCount();
  } finally {
    await closePrisma();
  }
});

test("user search normalizes missing badges and returns only the highest-ranked result at limit one", async () => {
  expect(await searchUsers("  ")).toEqual([]);
  expect(await searchUsers(` ${keyword} `, 1)).toEqual([
    expect.objectContaining({
      badges: [],
      id: firstUser,
      username: `${keyword}-alice`,
    }),
  ]);
});

test("post search hydrates the author, media, community, and timestamp", async () => {
  expect(await searchPosts(keyword, 1)).toEqual([
    expect.objectContaining({
      authorId: firstUser,
      authorUsername: `${keyword}-alice`,
      community: { slug: `${keyword}-first` },
      createdAt,
      id: postId,
      previewMedia: { id: mediaId, thumbnailKey: "thumb", type: "IMAGE" },
    }),
  ]);
});

test("community search sorts by active member count before applying the limit", async () => {
  expect(await searchCommunitiesForSearch(keyword, 1)).toEqual([
    expect.objectContaining({ id: primaryCommunity, memberCount: 2 }),
  ]);
});
