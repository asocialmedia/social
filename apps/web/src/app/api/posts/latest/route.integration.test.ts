import { afterAll, expect, mock, test } from "bun:test";

import {
  closePrisma,
  prisma,
  recordPromotionObservations,
  redis,
  toPrismaDateTime,
} from "@asm/db";

import { disposableUsers } from "@/lib/test-support/disposable-users";

const users = disposableUsers("Latest feed tests");
const tables = prisma.orm.public;
const communityIds: string[] = [];
let viewer: string | null = null;

mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => (viewer ? { user: { id: viewer } } : null),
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
  } finally {
    redis.disconnect();
    await closePrisma();
  }
});

function fetchPage(parameters: Record<string, string> = {}) {
  const url = new URL("http://localhost/api/posts/latest");
  url.search = new URLSearchParams(parameters).toString();
  return GET(new Request(url));
}

test("interleaves subscribed community posts with global posts and responses, preserving timeline filters", async () => {
  const [author, reader] = await Promise.all([users.create(), users.create()]);
  const [subscribed, unlisted] = await tables.Communities.createAll(
    ["Subscribed", "Unsubscribed"].map((name) => ({
      description: name,
      name,
      ownerId: author,
      slug: crypto.randomUUID(),
    }))
  );
  communityIds.push(subscribed.id, unlisted.id);
  await tables.CommunitySubscriptions.create({
    communityId: subscribed.id,
    userId: reader,
  });
  const base = Date.now() + 60_000;
  const post = (content: string, offset: number) => ({
    content,
    createdAt: toPrismaDateTime(new Date(base + offset)),
    userId: author,
  });
  const root = await tables.Posts.create(post("Global post", 1));
  const [reply, communityPost] = await tables.Posts.createAll([
    { ...post("Global reply", 2), parentPostId: root.id, rootPostId: root.id },
    { ...post("Subscribed post", 3), communityId: subscribed.id },
    { ...post("Unsubscribed post", 4), communityId: unlisted.id },
    { ...post("Moderated global post", 5), moderated: true },
    { ...post("Global Gust", 6), isGust: true },
  ]);
  viewer = author;
  const unsubscribed = await fetchPage({ excludeModerated: "1", take: "2" });
  expect(unsubscribed.status).toBe(200);
  expect(await unsubscribed.json()).toMatchObject({
    posts: [{ id: reply.id }, { id: root.id }],
  });

  viewer = reader;
  const response = await fetchPage({ excludeModerated: "1", take: "2" });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    nextCursor: reply.id,
    posts: [
      expect.objectContaining({ id: communityPost.id }),
      expect.objectContaining({ id: reply.id }),
    ],
  });
  const second = await fetchPage({
    cursor: reply.id,
    excludeModerated: "1",
    take: "1",
  });
  expect(second.status).toBe(200);
  expect(await second.json()).toMatchObject({ posts: [{ id: root.id }] });
});

test("archive excludes durable dismissals, bans and blocks in either direction", async () => {
  const [reader, author, blocked, blocker, banned] = await Promise.all(
    Array.from({ length: 5 }, () => users.create())
  );
  viewer = reader;
  await Promise.all([
    tables.Blocks.createAll([
      { blockedId: blocked, blockerId: reader },
      { blockedId: reader, blockerId: blocker },
    ]),
    tables.Users.where({ id: banned }).updateFirst({ banned: true }),
  ]);
  const [allowed, dismissed, byBlocked, byBlocker, byBanned] =
    await tables.Posts.createAll(
      [author, author, blocked, blocker, banned].map((userId) => ({
        content: "Archive fixture for a readable older post",
        createdAt: toPrismaDateTime(new Date(Date.now() + 120_000)),
        userId,
      }))
    );
  await tables.RecommendationEvents.create({
    eventType: "NOT_INTERESTED",
    postId: dismissed.id,
    userId: reader,
  });

  const response = await fetchPage({ archive: "1" });
  expect(response.status).toBe(200);
  const page = await response.json();
  expect(page.posts).toContainEqual(
    expect.objectContaining({ id: allowed.id })
  );
  for (const post of [dismissed, byBlocked, byBlocker, byBanned]) {
    expect(page.posts).not.toContainEqual(
      expect.objectContaining({ id: post.id })
    );
  }
});

test("image ads leave Latest without leaking OCR or deleting original posts", async () => {
  const author = await users.create();
  viewer = await users.create();
  const [ad, ordinary] = await tables.Posts.createAll(
    ["A photo", "A map"].map((content) => ({
      content,
      userId: author,
      createdAt: toPrismaDateTime(new Date(Date.now() + 120_000)),
    }))
  );
  await tables.PostMedia.createAll(
    [ad, ordinary].map(({ id }, index) => ({
      id: crypto.randomUUID(),
      postId: id,
      userId: author,
      _type: "IMAGE" as const,
      status: "READY" as const,
      mimeType: "image/jpeg",
      url: "https://example.test/image.jpg",
      ocrText: index ? "Private fixture text" : "SHOP NOW 50% OFF",
    }))
  );
  const response = await fetchPage({ take: "20" });
  const page = await response.json();
  expect(page.posts).toContainEqual(
    expect.objectContaining({ id: ordinary.id })
  );
  expect(page.posts).not.toContainEqual(expect.objectContaining({ id: ad.id }));
  expect(JSON.stringify(page)).not.toContain("Private fixture text");
  expect(await tables.Posts.where({ id: ad.id }).first()).toBeTruthy();
});

test("Latest honors late service evidence for the exact preview and complete attachment set", async () => {
  const userId = await users.create();
  viewer = await users.create();
  const embeds = [
    {
      type: "link",
      url: "https://studio.example/",
      title: "Agencia de servicios",
    },
  ];
  const post = await tables.Posts.create({
    userId,
    content: "Ofrecemos servicios de consultoría. ¡Contáctanos hoy!",
    createdAt: toPrismaDateTime(new Date(Date.now() + 180_000)),
    embeds,
  });
  const attachments = await tables.PostMedia.createAll(
    [1, 2].map((index) => ({
      id: crypto.randomUUID(),
      postId: post.id,
      userId,
      _type: "IMAGE" as const,
      status: "READY" as const,
      mimeType: "image/jpeg",
      url: `https://example.test/${index}.jpg`,
    }))
  );
  const visible = async () => {
    const response = await fetchPage();
    expect(response.status).toBe(200);
    const page: { posts: { id: string }[] } = await response.json();
    return page.posts.some((item) => item.id === post.id);
  };
  expect(await visible()).toBe(true);
  await recordPromotionObservations([
    {
      post: { ...post, embeds, attachments: attachments.toReversed() },
      model: null,
      evidence: "service_offer",
    },
  ]);
  expect(await visible()).toBe(false);
  await tables.Posts.where({ id: post.id }).updateAndCount({
    embeds: [{ ...embeds[0], title: "Independent review" }],
  });
  expect(await visible()).toBe(true);
});
