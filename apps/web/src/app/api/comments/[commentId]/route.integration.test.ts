import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import {
  closePrisma,
  closeQueueConnections,
  commentChannel,
  createSubscriberConnection,
  prisma,
  rawExecute,
  redis,
} from "@asm/db";

import { disposableUsers } from "@/lib/test-support/disposable-users";

import addDeleteConstraint from "./test-sql/add-delete-constraint.sql" with { type: "text" };
import dropDeleteConstraint from "./test-sql/drop-delete-constraint.sql" with { type: "text" };

const users = disposableUsers("Comment deletion tests");
const tables = prisma.orm.public;
const protectedCommentId = "asm-test-protected-comment";
let viewer: string | null;
let writer: string;
let author: string;
let postId: string;
let commentId: string;

mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => (viewer ? { user: { id: viewer } } : null),
}));
const { DELETE } = await import("./route");

beforeEach(async () => {
  [writer, author] = await Promise.all([users.create(), users.create()]);
  viewer = writer;
  const post = await tables.Posts.create({
    content: "Comment deletion fixture",
    userId: author,
  });
  postId = post.id;
  ({ id: commentId } = await tables.Comments.create({
    content: "Original comment",
    postId,
    userId: writer,
  }));
});

afterEach(async () => {
  await tables.AuraLogs.where((row) => row.postId.eq(postId)).deleteAndCount();
  await users.clean();
});

afterAll(async () => {
  await closeQueueConnections();
  redis.disconnect();
  await closePrisma();
});

function call(id = commentId) {
  return DELETE(
    new Request(`http://localhost/api/comments/${id}`, { method: "DELETE" }),
    {
      params: Promise.resolve({ commentId: id }),
    }
  );
}

test("rejects guests, unknown comments and comments owned by others", async () => {
  viewer = null;
  const unauthorized = await call();
  expect(unauthorized.status).toBe(401);
  viewer = writer;
  const missing = await call(crypto.randomUUID());
  expect(missing.status).toBe(404);
  viewer = author;
  const forbidden = await call();
  expect(forbidden.status).toBe(403);
  expect(await tables.Comments.first({ id: commentId })).toMatchObject({
    content: "Original comment",
    deleted: false,
  });
});

test("deletes the comment and publishes one event even when the request is retried", async () => {
  await tables.Comments.where({ id: commentId }).updateFirst({
    creationAura: 2,
  });
  await tables.Users.where({ id: writer }).updateFirst({ aura: 10 });
  const subscriber = createSubscriberConnection();
  const channel = commentChannel(postId);
  const messages: string[] = [];
  const barrier = crypto.randomUUID();
  const received = Promise.withResolvers<boolean>();
  subscriber.on("message", (_channel, message) => {
    if (message === barrier) {
      received.resolve(true);
    } else {
      messages.push(message);
    }
  });
  await subscriber.subscribe(channel);
  try {
    const first = await call();
    expect(first.status).toBe(200);
    expect(await first.json()).toMatchObject({
      content: "",
      deleted: true,
      id: commentId,
    });
    const repeated = await call();
    expect(repeated.status).toBe(200);
    expect(await repeated.json()).toEqual({ deleted: true, id: commentId });
    expect(await tables.Comments.first({ id: commentId })).toMatchObject({
      content: "",
      deleted: true,
    });
    expect(await tables.Users.first({ id: writer })).toMatchObject({ aura: 8 });
    const ledger = await tables.AuraLogs.where((row) =>
      row.commentId.eq(commentId)
    ).all();
    expect(ledger).toEqual([
      expect.objectContaining({
        _type: "COMMENT_CREATION",
        amount: -2,
        userId: writer,
      }),
    ]);
    await redis.publish(channel, barrier);
    const timeout = setTimeout(
      () => received.reject(new Error("Comment event was not delivered")),
      2000
    );
    try {
      await received.promise;
    } finally {
      clearTimeout(timeout);
    }
    expect(messages.map((message) => JSON.parse(message))).toEqual([
      expect.objectContaining({
        comment: expect.objectContaining({ id: commentId }),
        kind: "comment.deleted",
        postId,
      }),
    ]);
  } finally {
    subscriber.disconnect();
  }
});

test("returns generic copy and leaves the comment intact when PostgreSQL rejects deletion", async () => {
  await tables.Comments.create({
    content: "Protected comment",
    id: protectedCommentId,
    postId,
    userId: writer,
  });
  await rawExecute(addDeleteConstraint);
  try {
    const response = await call(protectedCommentId);
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      error: "Couldn't delete that eddie, try again?",
    });
    expect(
      await tables.Comments.first({ id: protectedCommentId })
    ).toMatchObject({
      content: "Protected comment",
      deleted: false,
    });
  } finally {
    await rawExecute(dropDeleteConstraint);
  }
});
