import { afterAll, beforeAll, expect, mock, test } from "bun:test";

import {
  closePrisma,
  prisma,
  readNetworkPreferences,
  redis,
  saveNetworkPreferences,
  toPrismaDateTime,
  upsertExternalPostSnapshot,
} from "@asm/db";
import type { ExternalPost } from "@asm/protocols/contracts";

const userId = crypto.randomUUID();
const viewerId = crypto.randomUUID();
const uri = `at://did:plc:author/app.bsky.feed.post/${crypto.randomUUID()}`;
const post: ExternalPost = {
  author: {
    displayName: "Author",
    handle: "author.test",
    id: "did:plc:author",
    labels: [],
    source: "bluesky",
    upstreamCounts: {},
    url: "https://bsky.app/profile/author.test",
  },
  createdAt: new Date().toISOString(),
  id: uri,
  indexedAt: new Date().toISOString(),
  labels: [],
  languages: ["en"],
  media: [],
  revision: "1",
  segments: [{ text: "Profile fixture" }],
  source: "bluesky",
  text: "Profile fixture",
  upstreamCounts: { likes: 1, quotes: 0, replies: 0, reposts: 0 },
  url: "https://bsky.app/profile/author.test/post/example",
};
mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => Promise.resolve({ user: { id: userId } }),
}));
const upstream = mock((): Promise<ExternalPost[]> => Promise.resolve([post]));
mock.module("./service", () => ({ readBlueskyPosts: upstream }));
const { profileExternalActivity } = await import("./profile-activity");
const { GET: responses } =
  await import("@/app/api/users/[userId]/responses/route");
let externalId = "";
let responseId = "";
let commentId = "";
const createdExternalIds: string[] = [];

beforeAll(async () => {
  if (process.env.ASM_TEST_CONTAINERS !== "1") {
    throw new Error(
      "Run profile activity integration tests with bun run test --integration."
    );
  }
  await prisma.orm.public.Users.createAll(
    [userId, viewerId].map((id) => ({
      displayName: "Profile fixture",
      id,
      username: `profile-${id}`,
    }))
  );
  externalId = await upsertExternalPostSnapshot(post);
  createdExternalIds.push(externalId);
  await prisma.orm.public.ExternalEngagements.create({
    amplified: true,
    externalPostId: externalId,
    userId,
  });
  const comment = await prisma.orm.public.ExternalComments.create({
    content: "An eddie on Bluesky",
    externalPostId: externalId,
    requestId: crypto.randomUUID(),
    userId,
  });
  commentId = comment.id;
  const response = await prisma.orm.public.Posts.create({
    content: "A Fleet responding to Bluesky",
    externalParentId: externalId,
    userId,
  });
  responseId = response.id;
});

afterAll(async () => {
  await prisma.orm.public.ExternalComments.where({ userId }).deleteAndCount();
  await prisma.orm.public.Users.where((row) =>
    row.id.in([userId, viewerId])
  ).deleteAndCount();
  if (createdExternalIds.length > 0) {
    await prisma.orm.public.ExternalPosts.where((row) =>
      row.id.in(createdExternalIds)
    ).deleteAndCount();
  }
  await closePrisma();
  redis.disconnect();
});

test("persisted Bluesky amplifications and eddies appear in their profile activity feeds", async () => {
  const amplified = await profileExternalActivity(
    userId,
    userId,
    "amplified",
    new AbortController().signal
  );
  expect(amplified.items[0]?.post?.id).toBe(uri);
  expect(amplified.items[0]?.post?.asm?.amplified).toBe(true);
  const eddies = await profileExternalActivity(
    userId,
    userId,
    "eddies",
    new AbortController().signal
  );
  expect(eddies.items[0]?.comment?.content).toBe("An eddie on Bluesky");
  expect(eddies.items[0]?.post?.id).toBe(uri);
});

test("another reader sees the owner's activity with their own interaction state", async () => {
  const { signal } = new AbortController();
  const amplified = await profileExternalActivity(
    userId,
    viewerId,
    "amplified",
    signal
  );
  expect(amplified.items[0]).toMatchObject({
    post: { asm: { amplified: false }, id: uri },
  });
  const eddies = await profileExternalActivity(
    userId,
    viewerId,
    "eddies",
    signal
  );
  expect(eddies.items[0]).toMatchObject({
    comment: {
      content: "An eddie on Bluesky",
      id: commentId,
      user: {
        avatarUrl: null,
        displayName: "Profile fixture",
        id: userId,
        username: `profile-${userId}`,
      },
    },
    post: { id: uri },
  });
});

const readAmplifiedActivity = () =>
  profileExternalActivity(
    userId,
    viewerId,
    "amplified",
    new AbortController().signal
  );

test("known missing sources stay hidden, while an upstream outage preserves an available snapshot", async () => {
  const entry = prisma.orm.public.ExternalPosts.where({ id: externalId });
  const stored = await entry.first();
  if (!stored) {
    throw new Error("Missing stored external post");
  }
  upstream.mockClear();
  try {
    await entry.updateFirst({ available: false });
    const knownMissing = await readAmplifiedActivity();
    expect(knownMissing.items[0]?.post).toBeNull();
    expect(upstream).not.toHaveBeenCalled();

    await entry.updateFirst({
      available: true,
      checkedAt: toPrismaDateTime(new Date(0)),
    });
    upstream.mockResolvedValueOnce([]);
    const confirmedMissing = await readAmplifiedActivity();
    expect(confirmedMissing.items[0]?.post).toBeNull();

    upstream.mockRejectedValueOnce(new Error("Provider unavailable"));
    const outage = await readAmplifiedActivity();
    expect(outage.items[0]?.post?.id).toBe(uri);
    expect(upstream).toHaveBeenCalledTimes(2);
  } finally {
    await entry.updateFirst({
      available: stored.available,
      checkedAt: stored.checkedAt,
    });
  }
});

test("stored viewer preferences withhold avoided posts and explicit eddie text", async () => {
  const { preferences, revision } = await readNetworkPreferences(viewerId);
  await saveNetworkPreferences(
    viewerId,
    { ...preferences, avoidedTopics: ["fixture"], showExplicitContent: false },
    revision
  );
  await prisma.orm.public.ExternalComments.where({ id: commentId }).updateFirst(
    {
      content: "#nsfw explicit pornography",
    }
  );
  const { signal } = new AbortController();
  const amplified = await profileExternalActivity(
    userId,
    viewerId,
    "amplified",
    signal
  );
  expect(amplified.items[0]?.post).toBeNull();
  const eddies = await profileExternalActivity(
    userId,
    viewerId,
    "eddies",
    signal
  );
  expect(eddies.items[0]?.comment).toMatchObject({
    content: "",
    withheld: true,
  });
});

test("the continuation starts after the last served amplification", async () => {
  const created = await Promise.all(
    Array.from({ length: 21 }, async () => {
      const id = await upsertExternalPostSnapshot({
        ...post,
        id: `at://did:plc:author/app.bsky.feed.post/${crypto.randomUUID()}`,
      });
      createdExternalIds.push(id);
      return id;
    })
  );
  const at = toPrismaDateTime(new Date(Date.now() + 60_000));
  await prisma.orm.public.ExternalEngagements.createAll(
    created.map((id) => ({
      amplified: true,
      amplifiedAt: at,
      externalPostId: id,
      userId,
    }))
  );
  const ordered = created.toSorted().toReversed();
  const { signal } = new AbortController();
  const first = await profileExternalActivity(
    userId,
    userId,
    "amplified",
    signal
  );
  expect(first.items.map((item) => item.id)).toEqual(ordered.slice(0, 20));
  expect(first.nextCursor?.id).toBe(ordered[19]);
  const second = await profileExternalActivity(
    userId,
    userId,
    "amplified",
    signal,
    first.nextCursor ?? undefined
  );
  expect(second.items.map((item) => item.id)).toEqual([
    ordered[20],
    externalId,
  ]);
  expect(second.nextCursor).toBeNull();
});

test("Responses includes a Fleet whose only parent is a Bluesky reference", async () => {
  const response = await responses(
    new Request("http://localhost/profile/responses"),
    { params: Promise.resolve({ userId }) }
  );
  const page = await response.json();
  expect(response.status).toBe(200);
  expect(page.posts.map((entry: { id: string }) => entry.id)).toContain(
    responseId
  );
  expect(page.posts[0].externalParent.uri).toBe(uri);
});
