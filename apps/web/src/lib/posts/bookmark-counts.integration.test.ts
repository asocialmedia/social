import { afterAll, expect, test } from "bun:test";

import { closePrisma, prisma } from "@asm/db";

import { disposableUsers } from "@/lib/test-support/disposable-users";

import { getBookmarkCounts } from "./bookmark-counts";

const users = disposableUsers("Bookmark totals");

afterAll(async () => {
  await users.clean();
  await closePrisma();
});

test("counts only the viewer's saves and keeps Gusts out of the navigation badge", async () => {
  const tables = prisma.orm.public;
  const viewer = await users.create();
  const other = await users.create();
  expect(await getBookmarkCounts(viewer)).toEqual({
    gustCount: 0,
    postCount: 0,
    lemmyCount: 0,
    hnCount: 0,
    totalCount: 0,
  });
  const post = await tables.Posts.create({ content: "Post", userId: other });
  const gust = await tables.Posts.create({
    content: "Clip",
    isGust: true,
    userId: other,
  });
  await tables.Bookmarks.create({ postId: post.id, userId: viewer });
  await tables.Bookmarks.create({ postId: post.id, userId: other });
  await tables.Bookmarks.create({ postId: gust.id, userId: viewer });
  await tables.LemmyBookmark.create({
    userId: viewer,
    postId: "https://example.org/post/2",
    postRef: "signed-ref",
  });
  await tables.HNBookmark.create({ storyId: 42, userId: viewer });
  await tables.WorldBookmark.create({
    snapshot: "{}",
    storyKey: "topic",
    userId: viewer,
  });
  expect(await getBookmarkCounts(viewer)).toEqual({
    gustCount: 1,
    postCount: 1,
    hnCount: 2,
    lemmyCount: 1,
    totalCount: 4,
  });
  expect(await getBookmarkCounts(other)).toEqual({
    gustCount: 0,
    postCount: 1,
    lemmyCount: 0,
    hnCount: 0,
    totalCount: 1,
  });
});
