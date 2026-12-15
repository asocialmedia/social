import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";

import { getCommentDataQuery, mapCommentData } from "../client";
import prisma, { toPrismaDateTime } from "../prisma";
import {
  accountDeletionDeadline,
  accountDeletionIdentityDigest,
  hasAccountDeletionReservation,
  isActiveAccount,
  redactAccountComments,
  reserveAccountDeletionIdentities,
} from "./account-deletion";
import { requestAccountDeletion } from "./account-deletion-request";
import { resolveUsername } from "./username-aliases";

test("a pending deletion denies account resolution and preserves the claim until its deadline", async () => {
  const host = new URL(process.env.DATABASE_URL ?? "http://invalid").hostname;
  if (!["localhost", "127.0.0.1"].includes(host)) {
    throw new Error("Local test database required");
  }
  const userId = randomUUID();
  const username = `deleted-${userId}`;
  const secret = randomUUID();
  const identity = { kind: "username", value: username } as const;
  const digest = accountDeletionIdentityDigest(secret, identity);
  const acceptedAt = new Date();
  const purgeAt = accountDeletionDeadline(acceptedAt);

  try {
    await prisma.orm.public.Users.create({
      displayName: "Deletion fixture",
      id: userId,
      username,
    });
    expect(await isActiveAccount(userId)).toBe(true);
    expect(await resolveUsername(username)).toMatchObject({ id: userId });

    await prisma.transaction(async (transaction) => {
      await reserveAccountDeletionIdentities(
        transaction,
        secret,
        [identity],
        purgeAt
      );
      await transaction.orm.public.Users.where({ id: userId }).update({
        accountDeletionAcceptedAt: toPrismaDateTime(acceptedAt),
      });
      await transaction.orm.public.AccountDeletionRequests.create({
        acceptedAt: toPrismaDateTime(acceptedAt),
        purgeAt: toPrismaDateTime(purgeAt),
        userId,
      });
    });

    expect(await isActiveAccount(userId)).toBe(false);
    expect(await resolveUsername(username)).toBeNull();
    expect(await hasAccountDeletionReservation([digest])).toBe(true);
    await expect(
      prisma.orm.public.Users.where({ id: userId }).delete()
    ).rejects.toThrow();

    await prisma.orm.public.AccountDeletionReservations.where({
      digest,
    }).update({
      expiresAt: toPrismaDateTime(new Date(0)),
    });
    expect(await hasAccountDeletionReservation([digest])).toBe(false);
  } finally {
    await prisma.orm.public.AccountDeletionRequests.where({
      userId,
    }).deleteAndCount();
    await prisma.orm.public.AccountDeletionReservations.where({
      digest,
    }).deleteAndCount();
    await prisma.orm.public.Users.where({ id: userId }).deleteAndCount();
  }
});

test("redaction preserves another user's reply after the author row is erased", async () => {
  const host = new URL(process.env.DATABASE_URL ?? "http://invalid").hostname;
  if (!["localhost", "127.0.0.1"].includes(host)) {
    throw new Error("Local test database required");
  }
  const authorId = randomUUID();
  const otherId = randomUUID();
  const postId = randomUUID();
  const commentId = randomUUID();
  const replyId = randomUUID();

  try {
    await prisma.orm.public.Users.createAll(
      [authorId, otherId].map((id) => ({ displayName: id, id, username: id }))
    );
    await prisma.orm.public.Posts.create({
      content: "Thread",
      id: postId,
      userId: otherId,
    });
    await prisma.orm.public.Comments.create({
      content: "Original material",
      id: commentId,
      postId,
      userId: authorId,
    });
    await prisma.orm.public.Comments.create({
      content: "A preserved reply",
      id: replyId,
      parentId: commentId,
      postId,
      rootId: commentId,
      userId: otherId,
    });

    await prisma.transaction(async (transaction) => {
      await redactAccountComments(transaction, authorId);
      await transaction.orm.public.Users.where({ id: authorId }).delete();
    });
    const rows = await getCommentDataQuery(prisma.orm, otherId)
      .where({ postId })
      .all();
    const comments = rows.map(mapCommentData);
    expect(comments).toContainEqual(
      expect.objectContaining({
        accountDeleted: true,
        content: "",
        deleted: true,
        id: commentId,
        user: null,
        userId: null,
      })
    );
    expect(comments).toContainEqual(
      expect.objectContaining({
        content: "A preserved reply",
        id: replyId,
        parentId: commentId,
        rootId: commentId,
        userId: otherId,
      })
    );
  } finally {
    await prisma.orm.public.Posts.where({ id: postId }).deleteAndCount();
    await prisma.orm.public.Users.where((user) =>
      user.id.in([authorId, otherId])
    ).deleteAndCount();
  }
});

test("irreversible deletion revokes login, scrubs messages and queues storage", async () => {
  const host = new URL(process.env.DATABASE_URL ?? "http://invalid").hostname;
  if (!["localhost", "127.0.0.1"].includes(host)) {
    throw new Error("Local test database required");
  }
  const userId = randomUUID();
  const peer = randomUUID();
  const sessionId = randomUUID();
  const conversationId = randomUUID();
  const postId = randomUUID();
  const username = userId;
  const email = `${userId}@example.org`;
  const input = { userId, username, sessionId };
  try {
    await prisma.orm.public.Users.create({
      id: userId,
      username,
      email,
      displayName: "Original",
    });
    await prisma.orm.public.Users.create({
      id: peer,
      username: peer,
      displayName: peer,
    });
    await prisma.orm.public.Accounts.create({
      userId,
      providerId: "google",
      accountId: userId,
    });
    await prisma.orm.public.Sessions.create({
      id: sessionId,
      userId,
      token: randomUUID(),
      createdAt: toPrismaDateTime(new Date()),
      expiresAt: toPrismaDateTime(new Date(Date.now() + 600_000)),
    });
    await prisma.orm.public.Posts.create({
      id: postId,
      userId,
      content: "Personal",
    });
    await prisma.orm.public.Comments.create({
      postId,
      userId: peer,
      content: "Keep",
    });
    await prisma.orm.public.PostMedia.create({
      userId,
      postId,
      key: userId,
      url: "x",
    });
    await prisma.orm.public.MessageConversations.create({ id: conversationId });
    await prisma.orm.public.MessageConversationMembers.createAll(
      [userId, peer].map((id) => ({ userId: id, conversationId }))
    );
    await prisma.orm.public.Messages.create({
      conversationId,
      senderId: userId,
      ciphertext: "secret",
      iv: "iv",
    });
    const invalid = await requestAccountDeletion({
      ...input,
      sessionId: "wrong",
    });
    expect(invalid.status).toBe("reauthenticate");
    const mismatch = await requestAccountDeletion({
      ...input,
      username: "wrong",
    });
    expect(mismatch.status).toBe("confirmation-mismatch");
    const result = await requestAccountDeletion(input);
    expect(result.status).toBe("accepted");
    expect(await requestAccountDeletion(input)).toEqual(result);
    expect(await isActiveAccount(userId)).toBeFalse();
    expect(
      await prisma.orm.public.Sessions.where({ userId }).first()
    ).toBeNull();
    expect(
      await prisma.orm.public.Accounts.where({ userId }).first()
    ).toBeNull();
    expect(
      await prisma.orm.public.Messages.where({ conversationId }).first()
    ).toMatchObject({ ciphertext: "", iv: "" });
    expect(
      await prisma.orm.public.AccountDeletionObjects.where({ userId }).first()
    ).toMatchObject({ key: userId });
  } finally {
    await prisma.orm.public.AccountDeletionObjects.where({
      userId,
    }).deleteAndCount();
    await prisma.orm.public.AccountDeletionRequests.where({
      userId,
    }).deleteAndCount();
    await prisma.orm.public.MessageConversations.where({
      id: conversationId,
    }).deleteAndCount();
    await prisma.orm.public.Posts.where({ id: postId }).deleteAndCount();
    await prisma.orm.public.Users.where((u) =>
      u.id.in([userId, peer])
    ).deleteAndCount();
  }
});
