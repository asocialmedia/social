import { afterAll, afterEach, expect, mock, test } from "bun:test";

import { closePrisma, prisma, publishCommentEvent, redis } from "@asm/db";

import { disposableUsers } from "@/lib/test-support/disposable-users";

const users = disposableUsers("Comment stream policy tests");
let viewer: string;
mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => Promise.resolve({ user: { id: viewer } }),
}));
const { GET } = await import("./route");
const tables = prisma.orm.public;
const decoder = new TextDecoder();

async function openStream(postId: string, viewerId: string) {
  viewer = viewerId;
  const response = await GET(
    new Request(`http://localhost/api/posts/${postId}/comments/stream`),
    { params: Promise.resolve({ postId }) }
  );
  const reader = response.body?.getReader();
  if (!reader || response.status !== 200) {
    throw new Error("Failed to open a test stream");
  }
  const connected = await reader.read();
  expect(decoder.decode(connected.value)).toContain("event: connected");
  return reader;
}

async function nextEvent(reader: ReadableStreamDefaultReader<Uint8Array>) {
  const { value } = await reader.read();
  const raw = decoder.decode(value);
  expect(raw).toStartWith("event: comment\ndata: ");
  return JSON.parse(raw.slice(raw.indexOf("data: ") + 6)) as {
    kind: string;
    comment: { id: string; submissionId?: string };
  };
}

afterEach(users.clean);
afterAll(async () => {
  redis.disconnect();
  await closePrisma();
});

test("open streams apply bilateral blocks on a third party's thread and project each reader's attachments and votes", async () => {
  const [host, author, reader] = await Promise.all([
    users.create(),
    users.create(),
    users.create(),
  ]);
  const { id: postId } = await tables.Posts.create({
    userId: host,
    content: "Third-party thread",
  });
  const { id } = await tables.Comments.create({
    userId: author,
    postId,
    content: "Persisted comment",
  });
  const media = await tables.PostMedia.create({
    _type: "IMAGE",
    mimeType: "image/png",
    status: "READY",
    url: "https://example.test/test",
    commentId: id,
    userId: author,
    altText: "Current description",
  });
  await tables.CommentVotes.create({ commentId: id, userId: reader, value: 1 });
  const allowed = await tables.Comments.create({
    userId: host,
    postId,
    content: "Still visible",
  });
  const submissionId = crypto.randomUUID();
  const publish = (token: string = submissionId) =>
    publishCommentEvent({
      postId,
      kind: "comment.created",
      comment: {
        id,
        submissionId: token,
        content: "Stale text",
        userId: reader,
        attachments: [{ id: "not-current" }],
        vote: [{ userId: author, value: -1 }],
      },
    });
  const subscriber = await openStream(postId, reader);
  const own = await openStream(postId, author);
  try {
    await publish();
    const delivered = await nextEvent(subscriber);
    expect(delivered.comment).toMatchObject({
      id,
      content: "Persisted comment",
      userId: author,
      vote: [{ userId: reader, value: 1 }],
      attachments: [{ id: media.id, altText: "Current description" }],
    });
    expect(delivered.comment).not.toHaveProperty("submissionId");
    const receipt = await nextEvent(own);
    expect(receipt.comment).toMatchObject({
      submissionId,
      vote: [],
    });
    await publish("invalid");
    const malformed = await nextEvent(own);
    expect(malformed.comment).not.toHaveProperty("submissionId");
    await nextEvent(subscriber);
    const checkBlocked = async (blockerId: string, blockedId: string) => {
      await tables.Blocks.create({ blockerId, blockedId });
      await publish();
      // An allowed event after the blocked event proves it was discarded without
      // relying on a timeout or accidentally passing because the stream closed.
      await publishCommentEvent({
        postId,
        kind: "comment.created",
        comment: { id: allowed.id },
      });
      const next = await nextEvent(subscriber);
      expect(next.comment.id).toBe(allowed.id);
      await tables.Blocks.where({ blockerId, blockedId }).deleteAndCount();
    };
    await checkBlocked(reader, author);
    await checkBlocked(author, reader);

    const foreign = await tables.Posts.create({
      userId: host,
      content: "A separate thread",
    });
    const other = await tables.Comments.create({
      userId: author,
      postId: foreign.id,
      content: "Other thread",
    });
    await publishCommentEvent({
      postId,
      kind: "comment.created",
      comment: { id: other.id },
    });
    await tables.Comments.where({ id }).updateFirst({
      deleted: true,
      content: "",
    });
    await publish();
    await publishCommentEvent({
      postId,
      kind: "comment.deleted",
      comment: { id, submissionId, attachments: [{ id: media.id }] },
    });
    const deleted = await nextEvent(subscriber);
    expect(deleted).toMatchObject({
      kind: "comment.deleted",
      comment: { id, attachments: [], content: "", deleted: true },
    });
    expect(deleted.comment).not.toHaveProperty("submissionId");
  } finally {
    await Promise.all([subscriber.cancel(), own.cancel()]);
    await tables.PostMedia.where({ id: media.id }).deleteAndCount();
  }
});
