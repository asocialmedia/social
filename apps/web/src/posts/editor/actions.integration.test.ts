import {
  afterAll,
  afterEach,
  beforeEach,
  expect,
  mock,
  spyOn,
  test,
} from "bun:test";

import {
  MEDIA_ANALYZE_QUEUE,
  MEDIA_SCAN_QUEUE,
  NOTIFICATIONS_QUEUE,
  SYSTEM_MODERATION_USER_ID,
  closePrisma,
  closeQueueConnections,
  getQueue,
  prisma,
  redis,
} from "@asm/db";
import type { ExternalPost } from "@asm/protocols/contracts";

import { disposableUsers } from "@/lib/test-support/disposable-users";

const users = disposableUsers("Post editor tests");
const tables = prisma.orm.public;
const fixture = crypto.randomUUID();
const externalUri = `at://did:web:author.test/app.bsky.feed.post/${fixture}`;
const externalSource: ExternalPost = {
  author: {
    displayName: "Bluesky author",
    handle: "author.test",
    id: "did:web:author.test",
    labels: [],
    source: "bluesky",
    upstreamCounts: {},
    url: "https://bsky.app/profile/author.test",
  },
  createdAt: "2026-10-16T00:00:00.000Z",
  id: externalUri,
  indexedAt: "2026-10-16T00:00:00.000Z",
  labels: [],
  languages: [],
  media: [],
  revision: "cid",
  segments: [{ text: "Original" }],
  source: "bluesky",
  text: "Original",
  upstreamCounts: { likes: 0, quotes: 0, replies: 0, reposts: 0 },
  url: `https://bsky.app/profile/author.test/post/${fixture}`,
};
const actor = "https://mastodon.social/users/publisher";
const mastodonUri = `${actor}/statuses/41492`;
const original: ExternalPost = {
  ...externalSource,
  author: {
    ...externalSource.author,
    source: "mastodon",
    id: actor,
    handle: "publisher@mastodon.social",
    url: "https://mastodon.social/@publisher",
  },
  id: mastodonUri,
  url: "https://mastodon.social/@publisher/41492",
  revision: externalSource.createdAt,
  countersObservedAt: Date.now(),
  source: "mastodon",
  tags: [],
};
const conversations: string[] = [];
const tags: string[] = [];
let author: string;
let peer: string;
let sourceAvailable: boolean;
const cacheExpirations: {
  options: unknown;
  postId: string | null;
  tag: string;
}[] = [];
let attachment: string | undefined;
let observeExpiry: Promise<void> | undefined;

const readSource = mock(() =>
  Promise.resolve(sourceAvailable ? [externalSource] : [])
);
mock.module("@/lib/protocols/mastodon-service", () => ({
  readMastodonResource: ({ uri }: { uri: string }) =>
    Promise.resolve({
      post: sourceAvailable && uri === mastodonUri ? original : null,
      items: [],
    }),
}));
mock.module("@/lib/protocols/service", () => ({
  readBlueskyPosts: readSource,
}));
mock.module("server-only", () => ({}));
mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => ({ user: { id: author } }),
}));
mock.module("@/lib/seo/indexnow", () => ({
  submitManyToIndexNow: () => Promise.resolve(),
}));
mock.module("next/cache", () => ({
  revalidateTag: (tag: string, options: unknown) => {
    observeExpiry = (async () => {
      const media = attachment
        ? await tables.PostMedia.where({ id: attachment }).first()
        : null;
      cacheExpirations.push({ options, postId: media?.postId ?? null, tag });
    })();
  },
}));
const postsSent = mock(
  (_client: unknown, _did: string, _postId: string, _parts: unknown) =>
    Promise.resolve()
);
mock.module("@/lib/protocols/bluesky-write", () => ({
  writeBlueskyThread: postsSent,
}));
mock.module("@/lib/protocols/oauth", () => ({
  blueskyConnectionPermissions: (saved: string) => ({
    canReply: Boolean(saved),
  }),
  blueskyOAuthLexClient: (_id: string, did: string) => Promise.resolve({ did }),
}));
const { submitPost } = await import("./actions");

beforeEach(async () => {
  [author, peer] = await Promise.all([users.create(), users.create()]);
  attachment = undefined;
  observeExpiry = undefined;
  cacheExpirations.length = 0;
  postsSent.mockClear();
  readSource.mockClear();
  sourceAvailable = true;
});
afterEach(async () => {
  if (conversations.length) {
    await tables.MessageConversations.where((row) =>
      row.id.in(conversations)
    ).deleteAndCount();
    conversations.length = 0;
  }
  await users.clean();
});
afterAll(async () => {
  try {
    await tables.ExternalPosts.where({ uri: mastodonUri }).deleteAndCount();
    await tables.ExternalPosts.where({ uri: externalUri }).deleteAndCount();
    if (tags.length) {
      await tables.Tag.where((tag) => tag.id.in(tags)).deleteAndCount();
    }
  } finally {
    await closeQueueConnections();
    redis.disconnect();
    await closePrisma();
  }
});

const draft = { content: "A post", mediaIds: [], mentions: [], tags: [] };
async function publish(input: Partial<Parameters<typeof submitPost>[0]> = {}) {
  const post = await submitPost({ ...draft, ...input });
  if (!post) {
    throw new Error("Expected a published post");
  }
  return post;
}

const notifications = (postId: string) =>
  tables.Notifications.where({ postId })
    .select("_type", "id", "issuerId", "recipientId")
    .all();
const awards = (issuerId: string) =>
  tables.AuraLogs.where({ issuerId }).select("_type", "userId").all();

function mediaFixture(userId = author, messageConversationId?: string) {
  const id = crypto.randomUUID();
  return {
    _type: "IMAGE" as const,
    id,
    messageConversationId,
    mimeType: "image/png",
    status: "READY" as const,
    url: `https://example.test/media/${id}`,
    userId,
  };
}

test.each(["self", "peer", "mixed"] as const)(
  "persists mentions, notifications and aura awards for %s mentions",
  async (mode) => {
    const mentionIds =
      mode === "mixed" ? [author, peer] : [mode === "self" ? author : peer];
    const valid = mode === "self" ? [] : [peer];
    const post = await publish({ mentions: mentionIds });
    expect(
      await tables.Mentions.where({ postId: post.id }).select("userId").all()
    ).toEqual(valid.map((userId) => ({ userId })));
    const rows = await notifications(post.id);
    expect(rows).toHaveLength(valid.length + 1);
    expect(rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          _type: "PUBLISHED",
          issuerId: SYSTEM_MODERATION_USER_ID,
          recipientId: author,
        }),
        ...valid.map((recipientId) =>
          expect.objectContaining({
            _type: "MENTION",
            issuerId: author,
            recipientId,
          })
        ),
      ])
    );
    expect(await awards(author)).toEqual(
      expect.arrayContaining([
        { _type: "POST_CREATION", userId: author },
        ...valid.map((userId) => ({ _type: "MENTION_RECEIVED", userId })),
      ])
    );
    const aura = await awards(author);
    expect(aura).toHaveLength(valid.length + 1);

    const receipt = rows.find((row) => row._type === "PUBLISHED");
    if (!receipt) {
      throw new Error("Expected a published notification receipt");
    }
    const cleanup = await getQueue("maintenance").getJob(
      `cleanup-published-notif-${receipt.id}`
    );
    const delivery = await getQueue(NOTIFICATIONS_QUEUE).getJob(
      `notification-created-${receipt.id}`
    );
    expect(cleanup?.data).toEqual({ notificationId: receipt.id });
    expect(await cleanup?.getState()).toBe("delayed");
    expect(delivery?.data).toEqual({
      notificationId: receipt.id,
      recipientId: author,
    });
  }
);

test("publishing a new tag has a persisted UUID and post association", async () => {
  const name = `tag${fixture.slice(0, 8)}`;
  const post = await publish({ tags: [name] });
  const tag = await tables.Tag.where({ name }).first();
  if (!tag) {
    throw new Error("Expected a stored tag");
  }
  tags.push(tag.id);
  expect(tag.id).toMatch(/^[0-9a-f-]{36}$/u);
  expect(
    await tables.PostToTag.where({ a: post.id, b: tag.id }).first()
  ).not.toBeNull();
});

test("attachment ownership commits before cache expiry and queueing", async () => {
  const media = await tables.PostMedia.createAll([
    mediaFixture(),
    mediaFixture(),
  ]);
  attachment = media[0].id;
  const mediaIds = media.map(({ id }) => id);
  const post = await publish({ mediaIds });
  expect(
    await tables.PostMedia.where({ postId: post.id }).select("id").all()
  ).toEqual(expect.arrayContaining(mediaIds.map((id) => ({ id }))));
  const job = await getQueue(MEDIA_ANALYZE_QUEUE).getJob(
    `post-analyze-${post.id}`
  );
  expect(job?.data).toMatchObject({ postId: post.id });
  await observeExpiry;
  expect(cacheExpirations).toEqual([
    { options: { expire: 0 }, postId: post.id, tag: "media-object" },
  ]);
});

test("media queue failures after publishing use fixed log messages without attachment IDs", async () => {
  const [media] = await tables.PostMedia.createAll([mediaFixture()]);
  const cleanupError = new Error("Cleanup unavailable");
  const analysisError = new Error("Analysis unavailable");
  const cleanup = spyOn(
    getQueue(MEDIA_SCAN_QUEUE),
    "remove"
  ).mockRejectedValueOnce(cleanupError);
  const analysis = spyOn(getQueue(MEDIA_ANALYZE_QUEUE), "getJob")
    .mockResolvedValueOnce(undefined)
    .mockRejectedValueOnce(analysisError);
  const log = spyOn(console, "error").mockImplementation(() => {});
  try {
    const post = await publish({ mediaIds: [media.id] });
    const attached = await tables.PostMedia.where({ id: media.id }).first();
    expect(attached?.postId).toBe(post.id);
    expect(log).toHaveBeenCalledWith(
      "Failed to cancel media cleanup",
      cleanupError
    );
    expect(log).toHaveBeenCalledWith(
      "Failed to enqueue media analysis",
      analysisError
    );
  } finally {
    log.mockRestore();
    analysis.mockRestore();
    cleanup.mockRestore();
  }
});

test("a partial attachment claim rolls back both the post and the eligible attachment", async () => {
  const [owned, foreign] = await tables.PostMedia.createAll([
    mediaFixture(),
    mediaFixture(peer),
  ]);
  await expect(publish({ mediaIds: [owned.id, foreign.id] })).rejects.toThrow(
    "One or more attachments are invalid"
  );
  expect(await tables.Posts.where({ userId: author }).all()).toEqual([]);
  expect(await tables.PostMedia.where({ id: owned.id }).first()).toMatchObject({
    postId: null,
  });
  expect(cacheExpirations).toEqual([]);
});

test("rejects media bound to a message conversation", async () => {
  const conversation = await tables.MessageConversations.create({});
  conversations.push(conversation.id);
  const media = await tables.PostMedia.create(
    mediaFixture(author, conversation.id)
  );
  await expect(publish({ mediaIds: [media.id] })).rejects.toThrow(
    "One or more attachments are invalid"
  );
  expect(await tables.Posts.where({ userId: author }).all()).toEqual([]);
  expect(await tables.PostMedia.where({ id: media.id }).first()).toMatchObject({
    messageConversationId: conversation.id,
    postId: null,
  });
});

test("a direct response becomes part of the thread, notifies the author and records engagement", async () => {
  const parent = await tables.Posts.create({
    content: "A parent",
    userId: peer,
  });
  const response = await publish({ isGust: true, parentPostId: parent.id });
  expect(await tables.Posts.where({ id: response.id }).first()).toMatchObject({
    isGust: false,
    parentPostId: parent.id,
    rootPostId: parent.id,
    threadTopId: null,
  });
  expect(await notifications(response.id)).toContainEqual(
    expect.objectContaining({
      _type: "REPLY",
      recipientId: peer,
    })
  );
  expect(await tables.Posts.where({ id: parent.id }).first()).toMatchObject({
    aura: parent.aura + 1,
  });
  expect(await awards(author)).toContainEqual({
    _type: "COMMENT_RECEIVED",
    userId: peer,
  });
  const findEvent = () =>
    tables.RecommendationEvents.where({
      eventType: "COMMENT",
      postId: parent.id,
      userId: author,
    }).first();
  let recorded = await findEvent();
  const deadline = Date.now() + 2000;
  while (!recorded && Date.now() < deadline) {
    // oxlint-disable-next-line no-await-in-loop
    await Bun.sleep(20);
    // oxlint-disable-next-line no-await-in-loop
    recorded = await findEvent();
  }
  expect(recorded).not.toBeNull();
});

test("self-responses leave the parent's aura and response notifications untouched", async () => {
  const parent = await tables.Posts.create({
    content: "My parent post",
    userId: author,
  });
  const response = await publish({ parentPostId: parent.id });
  expect(response.parentPostId).toBe(parent.id);
  expect(await tables.Posts.where({ id: parent.id }).first()).toMatchObject({
    aura: parent.aura,
  });
  expect(await awards(author)).not.toContainEqual({
    _type: "COMMENT_RECEIVED",
    userId: author,
  });
  expect(await notifications(response.id)).toHaveLength(1);
});

test("a nested response carries both thread anchors and notifies the two authors", async () => {
  const other = await users.create();
  const root = await tables.Posts.create({ content: "The root", userId: peer });
  const parent = await tables.Posts.create({
    content: "First reply",
    parentPostId: root.id,
    rootPostId: root.id,
    userId: other,
  });
  const response = await publish({ parentPostId: parent.id });
  expect(await tables.Posts.where({ id: response.id }).first()).toMatchObject({
    parentPostId: parent.id,
    rootPostId: root.id,
    threadTopId: parent.id,
  });
  const rows = await notifications(response.id);
  const recipients = rows
    .filter((row) => row._type === "REPLY")
    .map(({ recipientId }) => recipientId)
    .toSorted();
  expect(recipients).toEqual([peer, other].toSorted());
});

test("rejects missing and moderated parents without writing a response", async () => {
  const moderated = await tables.Posts.create({
    content: "Moderated",
    moderated: true,
    userId: peer,
  });
  await expect(publish({ parentPostId: crypto.randomUUID() })).rejects.toThrow(
    "no longer exists"
  );
  await expect(publish({ parentPostId: moderated.id })).rejects.toThrow(
    "no longer available"
  );
  expect(await tables.Posts.where({ userId: author }).all()).toEqual([]);
});

test("a block hides the parent even when it has been moderated", async () => {
  const parent = await tables.Posts.create({
    content: "Private moderation state",
    moderated: true,
    userId: peer,
  });
  const pair = { blockerId: peer, blockedId: author };
  await tables.Blocks.create(pair);
  try {
    await expect(publish({ parentPostId: parent.id })).rejects.toThrow(
      "no longer exists"
    );
    expect(await tables.Posts.where({ userId: author }).all()).toEqual([]);
  } finally {
    await tables.Blocks.where(pair).deleteAndCount();
  }
});

test("rejects unavailable or mixed external parents without retaining a snapshot", async () => {
  await expect(
    publish({
      externalParentUri: externalUri,
      parentPostId: crypto.randomUUID(),
    })
  ).rejects.toThrow("one source");
  expect(readSource).not.toHaveBeenCalled();
  sourceAvailable = false;
  await expect(publish({ externalParentUri: externalUri })).rejects.toThrow(
    "unavailable"
  );
  expect(readSource).toHaveBeenCalledTimes(1);
  expect(
    await tables.ExternalPosts.where({ uri: externalUri }).first()
  ).toBeNull();
  expect(await tables.Posts.where({ userId: author }).all()).toEqual([]);
});

test("publishes a native fleet linked to a persisted server-verified external snapshot", async () => {
  const response = await publish({
    externalParentUri: externalUri,
    isGust: true,
  });
  const snapshot = await tables.ExternalPosts.where({
    uri: externalUri,
  }).first();
  expect(snapshot).toMatchObject({
    authorId: externalSource.author.id,
    available: true,
  });
  expect(await tables.Posts.where({ id: response.id }).first()).toMatchObject({
    externalParentId: snapshot?.id,
    isGust: false,
    parentPostId: null,
  });
  expect(readSource).toHaveBeenCalledTimes(1);
});

test("a local Mastodon response validates the origin, preserves its canonical parent and stores no source content", async () => {
  sourceAvailable = false;
  await expect(publish({ externalParentUri: mastodonUri })).rejects.toThrow(
    "unavailable"
  );
  sourceAvailable = true;
  const response = await publish({ externalParentUri: mastodonUri });
  const parent = await tables.ExternalPosts.where({ uri: mastodonUri }).first();
  expect(parent).toMatchObject({
    authorId: actor,
    source: "mastodon",
    snapshot: null,
  });
  const saved = await tables.Posts.where({ id: response.id }).first();
  expect(saved?.externalParentId).toBe(parent?.id);
  expect(readSource).not.toHaveBeenCalled();
});

test("cross-posts require per-draft opt-in and the matching linked account", async () => {
  const blueskyDid = `did:plc:${fixture}`;
  await tables.Accounts.create({
    userId: author,
    accountId: blueskyDid,
    providerId: "bluesky",
    idToken: "fixture",
  });
  const local = await publish();
  expect(local.blueskyDelivery).toBeUndefined();
  const wrong = await publish({ blueskyDid: "did:plc:other" });
  expect(wrong.blueskyDelivery).toBe("incomplete");
  const reply = await publish({ blueskyDid, parentPostId: local.id });
  expect(reply.blueskyDelivery).toBe("incomplete");
  expect(postsSent).not.toHaveBeenCalled();
  const content = "x".repeat(300);
  const linked = await publish({ blueskyDid, content: `${content}y` });
  expect(linked.blueskyDelivery).toBe("published");
  expect(postsSent.mock.calls.at(0)?.slice(0, 4)).toEqual([
    { did: blueskyDid },
    blueskyDid,
    linked.id,
    [
      { characters: 300, text: content },
      { characters: 1, text: "y" },
    ],
  ]);
  postsSent.mockRejectedValueOnce(new Error("PDS timeout"));
  const partial = await publish({ blueskyDid });
  expect(partial.blueskyDelivery).toBe("incomplete");
  expect(await tables.Posts.where({ id: partial.id }).first()).toBeTruthy();
});
