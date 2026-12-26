import { afterAll, expect, mock, test } from "bun:test";

import { closePrisma, prisma, redis } from "@asm/db";

import { getTrendingTopics } from "@/components/home/sidebars/right/topic-actions";
import { disposableUsers } from "@/lib/test-support/disposable-users";

const users = disposableUsers("Explore search tests");
const tables = prisma.orm.public;
const tagIds: string[] = [];
const communityIds: string[] = [];

mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => null,
}));
const { GET } = await import("./route");

afterAll(async () => {
  try {
    if (communityIds.length) {
      await tables.Communities.where((row) =>
        row.id.in(communityIds)
      ).deleteAndCount();
    }
    await users.clean();
    if (tagIds.length) {
      await tables.Tag.where((row) => row.id.in(tagIds)).deleteAndCount();
    }
  } finally {
    redis.disconnect();
    await closePrisma();
  }
});

function search(q: string, tab = "for-you", take = "20") {
  const url = new URL("http://localhost/api/explore/search");
  url.search = new URLSearchParams({ q, tab, take }).toString();
  return GET(new Request(url));
}

async function postIds(response: Response) {
  expect(response.status).toBe(200);
  const { posts } = (await response.json()) as { posts: { id: string }[] };
  return posts.map(({ id }) => id);
}

test("returns empty arrays when the query string is empty", async () => {
  const response = await search(" ");
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ posts: [], users: [] });
});

test("matches all six search sources and applies Gust, moderation and visibility filters to each", async () => {
  const userId = await users.create();
  const keyword = `viral${crypto.randomUUID().slice(0, 8)}`;
  const source = await tables.Posts.create({ content: "A thread", userId });
  const community = await tables.Communities.create({
    _type: "PRIVATE",
    description: "A private group",
    name: "Private group",
    ownerId: userId,
    slug: crypto.randomUUID(),
  });
  communityIds.push(community.id);
  const columns = [
    {},
    { isGust: false },
    { moderated: true },
    { rootPostId: source.id },
    { explicitContent: true },
    { communityId: community.id },
  ];
  const tag = await tables.Tag.create({
    id: crypto.randomUUID(),
    name: keyword,
  });
  tagIds.push(tag.id);
  const groups = await Promise.all(
    ["content", "tag", "semantic", "transcript", "ocr", "mediaSemantic"].map(
      async (searchSource) => {
        const posts = await tables.Posts.createAll(
          columns.map((filters) => ({
            content: searchSource === "content" ? keyword : "A matching Gust",
            isGust: true,
            semanticTags: searchSource === "semantic" ? [keyword] : [],
            userId,
            ...filters,
          }))
        );
        if (searchSource === "tag") {
          await tables.PostToTag.createAll(
            posts.map(({ id }) => ({ a: id, b: tag.id }))
          );
        }
        if (["transcript", "ocr", "mediaSemantic"].includes(searchSource)) {
          await tables.PostMedia.createAll(
            posts.map(({ id }) => ({
              _type: "VIDEO",
              id: crypto.randomUUID(),
              mimeType: "video/mp4",
              ocrText: searchSource === "ocr" ? keyword : null,
              postId: id,
              semanticTags: searchSource === "mediaSemantic" ? [keyword] : [],
              status: "READY",
              transcript: searchSource === "transcript" ? keyword : null,
              url: "https://example.test/gust.mp4",
              userId,
            }))
          );
        }
        return posts[0].id;
      }
    )
  );
  const matched = await postIds(await search(keyword.toUpperCase(), "gusts"));
  expect(matched.toSorted()).toEqual(groups.toSorted());
  expect(await postIds(await search(keyword, "gusts", "2"))).toHaveLength(2);
  const before = await getTrendingTopics(true);
  expect(before.some((topic) => topic.hashtag === `#${keyword}`)).toBe(true);
  await tables.Users.where({ id: userId }).updateFirst({ banned: true });
  const after = await getTrendingTopics(true);
  expect(after.some((topic) => topic.hashtag === `#${keyword}`)).toBe(false);
  expect(await postIds(await search(keyword, "gusts"))).toEqual([]);
  expect(await postIds(await search(keyword, "trending"))).toEqual([]);
});

test("orders returned posts by persisted aura when tab=trending", async () => {
  const userId = await users.create();
  const keyword = `trending${crypto.randomUUID().slice(0, 8)}`;
  const [middle, top, bottom] = await tables.Posts.createAll(
    [50, 100, 25].map((aura) => ({ aura, content: keyword, userId }))
  );
  expect(await postIds(await search(keyword, "trending"))).toEqual([
    top.id,
    middle.id,
    bottom.id,
  ]);
});
