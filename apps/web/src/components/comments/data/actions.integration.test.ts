import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import {
  closePrisma,
  rawExecute,
  commentChannel,
  prisma,
  redis,
  parseCommentEvent,
  toPrismaDateTime,
} from "@asm/db";

import ensureDeletedAuthor from "./ensure-deleted-author.test.sql" with { type: "text" };

// Service-backed coverage for comment server actions.
// Verify persisted aura, attached media ownership, and Redis event delivery.
if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error(
    "Run comment actions integration tests with bun run test --integration."
  );
}

const tables = prisma.orm.public;
let viewer: string | null;
let fixtureViewer: string;
let author: string;
let postId: string;

mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => (viewer ? { user: { id: viewer } } : null),
}));
mock.module("next/cache", () => ({ revalidateTag: () => {} }));
const { deleteComment, submitComment } = await import("./actions");

async function createUser(id: string): Promise<void> {
  await tables.Users.create({
    aura: 12_000,
    createdAt: toPrismaDateTime(new Date(0)),
    displayName: id,
    email: `${id}@example.test`,
    id,
    username: id,
  });
}

beforeEach(async () => {
  viewer = `comment-actor-${crypto.randomUUID()}`;
  fixtureViewer = viewer;
  author = `comment-post-author-${crypto.randomUUID()}`;
  await Promise.all([createUser(viewer as string), createUser(author)]);
  const post = await tables.Posts.create({
    content: "Action post",
    userId: author,
  });
  postId = post.id;
});

afterEach(async () => {
  await tables.AuraLogs.where({ postId }).deleteAndCount();
  await tables.Comments.where({ postId }).deleteAndCount();
  await tables.Posts.where({ id: postId }).deleteAndCount();
  await tables.Users.where((user) =>
    user.id.in([fixtureViewer, author])
  ).deleteAndCount();
});

afterAll(async () => {
  redis.disconnect();
  await closePrisma();
});

test("submits and soft-deletes a comment via real storage", async () => {
  viewer = viewer as string;
  const post = await tables.Posts.where({ id: postId }).first();
  if (!post) {
    throw new Error("post fixture missing");
  }
  const created = await submitComment({
    content: "Hello",
    post,
    expectedViewerId: fixtureViewer,
    submissionId: crypto.randomUUID(),
  });
  expect(created.id).toBeString();
  const deleted = await deleteComment(created.id);
  expect(deleted.deletedAt).not.toBeNull();
});

test("rejects unauthenticated submissions", async () => {
  viewer = null;
  const post = await tables.Posts.where({ id: postId }).first();
  if (!post) {
    throw new Error("post fixture missing");
  }
  await expect(submitComment({ content: "Hi", post })).rejects.toThrow(
    "Unauthorized"
  );
});

async function fixturePost() {
  const post = await tables.Posts.where({ id: postId }).first();
  if (!post) {
    throw new Error("Missing comment post");
  }
  return post;
}

test("a queued web comment cannot publish after switching accounts", async () => {
  const post = await fixturePost();
  await expect(
    submitComment({
      content: "Previous viewer's draft",
      expectedViewerId: author,
      post,
      submissionId: crypto.randomUUID(),
    })
  ).rejects.toThrow("Account changed");
  expect(await tables.Comments.where({ postId }).all()).toEqual([]);
});

test("comment awards are stored on the row and reversed exactly on deletion", async () => {
  const post = await fixturePost();
  const comment = await submitComment({ content: "A useful reply", post });
  expect(await tables.Comments.where({ id: comment.id }).first()).toMatchObject(
    {
      creationAura: 1,
      postReceivedAura: 0,
      receivedAura: 1,
    }
  );
  expect(
    await tables.Notifications.where({ commentId: comment.id }).all()
  ).toMatchObject([
    {
      _type: "COMMENT",
      issuerId: fixtureViewer,
      recipientId: author,
    },
  ]);
  const balances = () =>
    Promise.all(
      [fixtureViewer, author].map((id) =>
        tables.Users.select("aura").where({ id }).first()
      )
    );
  expect(await balances()).toEqual([{ aura: 12_001 }, { aura: 12_001 }]);
  await deleteComment(comment.id);
  expect(await balances()).toEqual([{ aura: 12_000 }, { aura: 12_000 }]);
  expect(
    await tables.Notifications.where({ commentId: comment.id }).all()
  ).toEqual([]);
  const ledger = await tables.AuraLogs.where({ postId }).all();
  expect(ledger).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        _type: "COMMENT_CREATION",
        amount: -1,
        userId: fixtureViewer,
      }),
      expect.objectContaining({
        _type: "COMMENT_RECEIVED",
        amount: -1,
        userId: author,
      }),
    ])
  );
});

test("only an available attached image owned by the commenter can be claimed", async () => {
  const post = await fixturePost();
  const parent = await tables.Comments.create({
    content: "Existing comment",
    postId,
    userId: fixtureViewer,
  });
  const conversation = await tables.MessageConversations.create({});
  const makeMedia = (
    userId: string | null,
    links: {
      postId?: string;
      commentId?: string;
      messageConversationId?: string;
    } = {}
  ) =>
    tables.PostMedia.create({
      _type: "IMAGE",
      mimeType: "image/png",
      status: "READY",
      url: "https://example.test/image",
      userId,
      ...links,
    });
  const fixtures = await Promise.all([
    makeMedia(null),
    makeMedia(author),
    makeMedia(fixtureViewer, { postId }),
    makeMedia(fixtureViewer, { commentId: parent.id }),
    makeMedia(fixtureViewer, { messageConversationId: conversation.id }),
    makeMedia(fixtureViewer),
  ]);
  try {
    const [unowned, other, postMedia, commentMedia, dmMedia, own] = fixtures;
    for (const { id } of [unowned, other, postMedia, commentMedia, dmMedia]) {
      // oxlint-disable-next-line no-await-in-loop -- verify each denial before claiming an eligible attachment
      await expect(
        submitComment({ content: "Image", mediaIds: [id], post })
      ).rejects.toThrow("Eddies support images and GIFs only");
    }
    const comment = await submitComment({
      content: "",
      mediaIds: [own.id],
      post,
    });
    expect(await tables.PostMedia.where({ id: own.id }).first()).toMatchObject({
      commentId: comment.id,
    });
  } finally {
    await tables.PostMedia.where((row) =>
      row.id.in(fixtures.map(({ id }) => id))
    ).deleteAndCount();
    await tables.MessageConversations.where({
      id: conversation.id,
    }).deleteAndCount();
  }
});

test("self comments earn only the creation award and a foreign parent cannot be used", async () => {
  const post = await fixturePost();
  viewer = author;
  const own = await submitComment({ content: "Author comment", post });
  expect(await tables.Comments.where({ id: own.id }).first()).toMatchObject({
    creationAura: 1,
    receivedAura: 0,
  });
  const other = await tables.Posts.create({
    content: "Other discussion",
    userId: author,
  });
  try {
    viewer = fixtureViewer;
    await expect(
      submitComment({ content: "Reply", parentId: own.id, post: other })
    ).rejects.toThrow("Parent comment does not belong to this post");
    await expect(deleteComment(crypto.randomUUID())).rejects.toThrow(
      "Comment not found"
    );
  } finally {
    await tables.Posts.where({ id: other.id }).deleteAndCount();
  }
});

test("nested replies credit the correct authors and publish after persistence", async () => {
  const post = await fixturePost();
  const parentAuthor = crypto.randomUUID();
  await createUser(parentAuthor);
  const subscriber = redis.duplicate();
  const channel = commentChannel(postId);
  try {
    const parent = await tables.Comments.create({
      content: "Top-level thread",
      postId,
      userId: parentAuthor,
    });
    const delivery = Promise.withResolvers<string>();
    subscriber.once("message", (_channel, payload: string) =>
      delivery.resolve(payload)
    );
    await subscriber.subscribe(channel);
    const submissionId = crypto.randomUUID();
    const reply = await submitComment({
      submissionId,
      content: "Nested reply",
      parentId: parent.id,
      post,
    });
    const event = await Promise.race([
      delivery.promise.then(parseCommentEvent),
      Bun.sleep(2000).then(() => null),
    ]);
    expect(event).toMatchObject({
      comment: { id: reply.id, submissionId },
      kind: "comment.created",
      postId,
    });
    expect(await tables.Comments.where({ id: reply.id }).first()).toMatchObject(
      {
        creationAura: 1,
        parentId: parent.id,
        postReceivedAura: 1,
        receivedAura: 1,
        rootId: parent.id,
      }
    );
    const recipients = async (commentId: string) => {
      const rows = await tables.Notifications.where({ commentId }).all();
      return rows.map(({ recipientId }) => recipientId).toSorted();
    };
    expect(await recipients(reply.id)).toEqual(
      [author, parentAuthor].toSorted()
    );
    viewer = parentAuthor;
    const self = await submitComment({
      content: "Self reply",
      parentId: parent.id,
      post,
    });
    expect(await tables.Comments.where({ id: self.id }).first()).toMatchObject({
      creationAura: 1,
      postReceivedAura: 1,
      receivedAura: 0,
    });
    expect(await recipients(self.id)).toEqual([author]);
    await tables.Notifications.create({
      _type: "AMPLIFY",
      commentId: reply.id,
      issuerId: author,
      postId,
      recipientId: fixtureViewer,
    });
    viewer = fixtureViewer;
    await deleteComment(reply.id);
    expect(await recipients(reply.id)).toEqual([]);
    expect(await recipients(self.id)).toEqual([author]);
    expect(
      await tables.Users.where({ id: parentAuthor }).first()
    ).toMatchObject({ aura: 12_001 });
  } finally {
    subscriber.disconnect();
    await tables.Comments.where({ postId }).deleteAndCount();
    await tables.AuraLogs.where({ postId }).deleteAndCount();
    await tables.Users.where({ id: parentAuthor }).deleteAndCount();
  }
});

test("deleting a comment on a retained thread never debits the replacement author", async () => {
  const post = await fixturePost();
  const comment = await submitComment({ content: "Retained reply", post });
  await rawExecute(ensureDeletedAuthor, []);
  await tables.Posts.where({ id: postId }).updateFirst({
    userId: "sys-deleted",
  });
  await deleteComment(comment.id);
  expect(
    await tables.AuraLogs.where({ postId, userId: "sys-deleted" }).all()
  ).toEqual([]);
});
