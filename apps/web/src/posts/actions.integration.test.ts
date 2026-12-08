import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import {
  closePrisma,
  closeQueueConnections,
  getQueue,
  MODERATION_PENALTY_AURA,
  prisma,
  redis,
  SYSTEM_MODERATION_USER_ID,
} from "@asm/db";

// Service-backed coverage for post server actions.
// Verify ownership, aura, moderation, and cleanup against stored rows and jobs.
if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error(
    "Run post actions integration tests with bun run test --integration."
  );
}

const tables = prisma.orm.public;
let viewer: string | null;
let author: string;
let role: "user" | "admin";
const users = new Set<string>();
let postId: string;

mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => (viewer ? { user: { id: viewer, role } } : null),
}));
const revalidateTag = mock(() => {});
mock.module("next/cache", () => ({ revalidateTag }));
const { deletePost, updatePostModeration } = await import("./actions");

async function createUser(id: string): Promise<void> {
  await tables.Users.create({
    aura: 100,
    displayName: id,
    email: `${id}@example.test`,
    id,
    username: id,
  });
  users.add(id);
}

beforeEach(async () => {
  viewer = `post-actor-${crypto.randomUUID()}`;
  author = viewer;
  role = "user";
  revalidateTag.mockClear();
  await createUser(author);
  const post = await tables.Posts.create({
    content: "Deletable",
    userId: viewer as string,
  });
  postId = post.id;
});

afterEach(async () => {
  await tables.Posts.where({ id: postId })
    .deleteAndCount()
    .catch(() => null);
  if (users.size > 0) {
    await tables.AuraLogs.where((row) =>
      row.userId.in([...users])
    ).deleteAndCount();
    await tables.Users.where((row) => row.id.in([...users])).deleteAndCount();
    users.clear();
  }
});

afterAll(async () => {
  await closeQueueConnections();
  redis.disconnect();
  await closePrisma();
});

test("deletes the owner's post with no creation award or cache invalidation", async () => {
  const signalKey = `aura:signals:${author}`;
  await redis.set(signalKey, "cached", "EX", 60);
  await deletePost(postId);
  expect(await redis.getdel(signalKey)).toBe("cached");
  expect(await tables.Posts.where({ id: postId }).first()).toBeNull();
  expect(await tables.Users.where({ id: author }).first()).toMatchObject({
    aura: 100,
  });
  expect(await tables.AuraLogs.where({ userId: author }).all()).toEqual([]);
});

test("refuses to delete another user's post", async () => {
  const other = `post-other-${crypto.randomUUID()}`;
  await createUser(other);
  const foreign = await tables.Posts.create({
    content: "Theirs",
    userId: other,
  });
  await expect(deletePost(foreign.id)).rejects.toThrow("Unauthorized");
  await tables.Posts.where({ id: foreign.id }).deleteAndCount();
  await tables.Users.where({ id: other }).deleteAndCount();
});

test.each(["author", "admin"] as const)(
  "moderation by the %s penalizes once and leaves an anonymous notification",
  async (actor) => {
    if (actor === "admin") {
      viewer = crypto.randomUUID();
      role = "admin";
      await createUser(viewer);
    }
    await updatePostModeration(postId, { moderated: true });
    await updatePostModeration(postId, { moderated: true });
    expect(await tables.Posts.where({ id: postId }).first()).toMatchObject({
      moderated: true,
    });
    expect(await tables.Users.where({ id: author }).first()).toMatchObject({
      aura: 100 - MODERATION_PENALTY_AURA,
    });
    expect(await tables.AuraLogs.where({ postId }).all()).toMatchObject([
      {
        _type: "MODERATION_PENALTY",
        amount: -MODERATION_PENALTY_AURA,
        issuerId: viewer,
        targetUserId: author,
        userId: author,
      },
    ]);
    const notifications = await tables.Notifications.where({ postId }).all();
    expect(notifications).toMatchObject([
      {
        _type: "MODERATION",
        issuerId: SYSTEM_MODERATION_USER_ID,
        recipientId: author,
      },
    ]);
    const [notification] = notifications;
    if (!notification) {
      throw new Error("Missing persisted moderation notification");
    }
    const queue = getQueue("notifications");
    const jobId = `notification-created-${notification.id}`;
    let job = await queue.getJob(jobId);
    const deadline = Date.now() + 2000;
    while (!job && Date.now() < deadline) {
      // oxlint-disable-next-line no-await-in-loop -- observe the deferred enqueue
      await Bun.sleep(20);
      // oxlint-disable-next-line no-await-in-loop -- query the job after waiting
      job = await queue.getJob(jobId);
    }
    expect(job?.data).toMatchObject({
      notificationId: notification.id,
      recipientId: author,
    });
    await job?.remove();
    expect(revalidateTag).toHaveBeenCalledWith("og-post-card", { expire: 0 });
    expect(revalidateTag).toHaveBeenCalledWith("media-object", { expire: 0 });
    await updatePostModeration(postId, { moderated: false });
    expect(await tables.Notifications.where({ postId }).all()).toHaveLength(2);
    expect(await tables.AuraLogs.where({ postId }).all()).toHaveLength(1);
  }
);

test("explicit flag transitions notify without an aura adjustment", async () => {
  await updatePostModeration(postId, { explicitContent: true });
  expect(await tables.Posts.where({ id: postId }).first()).toMatchObject({
    explicitContent: true,
  });
  await updatePostModeration(postId, { explicitContent: true });
  await updatePostModeration(postId, { explicitContent: false });
  expect(await tables.Posts.where({ id: postId }).first()).toMatchObject({
    explicitContent: false,
  });
  expect(await tables.Notifications.where({ postId }).all()).toHaveLength(2);
  expect(await tables.AuraLogs.where({ postId }).all()).toEqual([]);
  expect(await tables.Users.where({ id: author }).first()).toMatchObject({
    aura: 100,
  });
});

test("anonymous and unrelated actors cannot moderate or delete a stored post", async () => {
  viewer = null;
  await expect(
    updatePostModeration(postId, { moderated: true })
  ).rejects.toThrow("Unauthorized");
  await expect(deletePost(postId)).rejects.toThrow("Unauthorized");
  viewer = crypto.randomUUID();
  await createUser(viewer);
  await expect(
    updatePostModeration(postId, { moderated: true })
  ).rejects.toThrow("Unauthorized");
  viewer = author;
  await expect(
    updatePostModeration(crypto.randomUUID(), { moderated: true })
  ).rejects.toThrow("Post not found");
  await expect(deletePost(crypto.randomUUID())).rejects.toThrow(
    "Post not found"
  );
});

test("post deletion reverses the stored creation award and keeps the unlinked ledger", async () => {
  await tables.AuraLogs.createAll([
    {
      _type: "POST_CREATION",
      amount: 8,
      issuerId: author,
      postId,
      targetUserId: author,
      userId: author,
    },
    {
      _type: "POST_ATTACHMENT_BONUS",
      amount: 15,
      issuerId: author,
      postId,
      targetUserId: author,
      userId: author,
    },
  ]);
  const media = await tables.PostMedia.create({
    _type: "IMAGE",
    key: `media/${postId}/orig`,
    mimeType: "image/png",
    postId,
    publishedKey: `media/${postId}/public`,
    status: "READY",
    url: "https://fixture.example.test/image.png",
    userId: author,
  });
  const signalKey = `aura:signals:${author}`;
  await redis.set(signalKey, "cached", "EX", 60);
  await deletePost(postId);
  expect(await redis.get(signalKey)).toBeNull();
  expect(await tables.Users.where({ id: author }).first()).toMatchObject({
    aura: 77,
  });
  expect(await tables.AuraLogs.where({ userId: author }).all()).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        _type: "POST_CREATION",
        amount: 8,
        postId: null,
      }),
      expect.objectContaining({
        _type: "POST_CREATION",
        amount: -8,
        postId: null,
      }),
      expect.objectContaining({
        _type: "POST_ATTACHMENT_BONUS",
        amount: 15,
        postId: null,
      }),
      expect.objectContaining({
        _type: "POST_ATTACHMENT_BONUS",
        amount: -15,
        postId: null,
      }),
    ])
  );
  const queue = getQueue("content-events");
  const jobs = await queue.getJobs(["waiting"]);
  const cleanup = jobs.find(
    (job) => job.name === "post-deleted" && job.data.postId === postId
  );
  expect(cleanup?.data).toMatchObject({
    mediaIds: [media.id],
    objectKeys: expect.arrayContaining([media.key, media.publishedKey]),
  });
  await cleanup?.remove();
});
