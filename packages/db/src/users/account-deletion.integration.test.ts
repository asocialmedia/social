import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";

import { getCommentDataQuery, mapCommentData } from "../client";
import { createCommunity } from "../communities/service";
import { requestChatExport } from "../messages/chat-export";
import { createDen } from "../messages/dens/den-service";
import { clearChatHistory } from "../messages/lifecycle";
import prisma, { toPrismaDateTime } from "../prisma";
import {
  accountDeletionDeadline,
  accountDeletionIdentityDigest,
  hasAccountDeletionReservation,
  isActiveAccount,
  redactAccountComments,
  reserveAccountDeletionIdentities,
} from "./account-deletion";
import { processAccountDeletion } from "./account-deletion-purge";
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
      await transaction.orm.public.Users.where({ id: userId }).updateFirst({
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
      prisma.orm.public.Users.where({ id: userId }).deleteFirst()
    ).rejects.toThrow();

    await prisma.orm.public.AccountDeletionReservations.where({
      digest,
    }).updateFirst({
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

    const avatar = await prisma.orm.public.PostMedia.create({
      commentId,
      url: "shared-avatar",
      userId: otherId,
    });
    await prisma.orm.public.MessageConversations.create({
      id: replyId,
      _type: "DEN",
      ownerId: otherId,
      avatarMediaId: avatar.id,
    });
    const attachment = await prisma.orm.public.PostMedia.create({
      commentId,
      url: "discard",
      originalName: "private",
      transcript: "sensitive",
    });
    await prisma.transaction(async (transaction) => {
      await redactAccountComments(transaction, authorId);
      await transaction.orm.public.Users.where({ id: authorId }).deleteFirst();
    });
    expect(
      await prisma.orm.public.PostMedia.where({ id: attachment.id }).first()
    ).toBeNull();
    expect(
      await prisma.orm.public.MessageConversations.where({
        id: replyId,
      }).first()
    ).toMatchObject({ avatarMediaId: avatar.id });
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
    await prisma.orm.public.MessageConversations.where({
      id: replyId,
    }).deleteAndCount();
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
  const communityId = randomUUID();
  const denId = randomUUID();
  const otherIdentifier = `email-verification-otp-other-${email}`;
  const input = {
    userId,
    username,
    sessionId,
    successors: { [communityId]: peer },
  };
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
    const media = await prisma.orm.public.PostMedia.create({
      userId,
      postId,
      key: userId,
      url: "x",
    });
    const derivativeKey = `thumbnail-${userId}`;
    await prisma.orm.public.PostMediaDerivatives.create({
      mediaId: media.id,
      key: derivativeKey,
      kind: "thumbnail",
      mimeType: "image/jpeg",
      pipelineVersion: "v1",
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
    await prisma.orm.public.Sessions.where({ id: sessionId }).updateFirst({
      impersonatedBy: peer,
    });
    const impersonated = await requestAccountDeletion(input);
    expect(impersonated.status).toBe("reauthenticate");
    await prisma.orm.public.Sessions.where({ id: sessionId }).updateFirst({
      impersonatedBy: null,
      createdAt: toPrismaDateTime(new Date(0)),
    });
    const stale = await requestAccountDeletion(input);
    expect(stale.status).toBe("reauthenticate");
    await prisma.orm.public.Sessions.where({ id: sessionId }).updateFirst({
      createdAt: toPrismaDateTime(new Date()),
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
    await prisma.orm.public.Communities.create({
      id: communityId,
      slug: communityId,
      name: "Keep",
      description: "Test",
      ownerId: userId,
    });
    await prisma.orm.public.CommunityMembers.create({
      userId: peer,
      communityId,
      role: "MODERATOR",
    });
    const room = await prisma.orm.public.CommunityChatRooms.create({
      name: "General",
      slug: "general",
      communityId,
      channelType: "TEXT",
      creatorId: userId,
    });
    await prisma.orm.public.CommunityChatMessages.create({
      roomId: room.id,
      sequence: 1n,
      changeSequence: 1n,
      senderId: userId,
      payload: { text: "erase" },
    });
    const blocked = await requestAccountDeletion({ ...input, successors: {} });
    expect(blocked.status).toBe("ownership-transfer-required");
    await prisma.orm.public.PostMedia.create({
      userId: peer,
      key: peer,
      url: "shared",
    });
    await prisma.orm.public.PostMedia.create({
      userId,
      key: peer,
      url: "shared",
    });
    const avatar = await prisma.orm.public.PostMedia.create({
      userId,
      key: denId,
      url: "avatar",
    });
    await prisma.orm.public.MessageConversations.create({
      id: denId,
      _type: "DEN",
      ownerId: peer,
      avatarMediaId: avatar.id,
    });
    await prisma.orm.public.Verification.createAll(
      [otherIdentifier, `email-verification-otp-${email}`].map(
        (identifier) => ({
          identifier,
          value: userId,
          expiresAt: toPrismaDateTime(new Date()),
        })
      )
    );
    await prisma.orm.public.MessageIncognitoSessions.create({
      conversationId,
      startedById: userId,
      startedByName: "Original",
      endedById: peer,
      endedByName: "Peer",
      endedAt: toPrismaDateTime(new Date()),
    });
    const exportKey = `export-${userId}`;
    await prisma.orm.public.MessageExportJobs.create({
      userId: peer,
      conversationId,
      snapshotSequence: 1,
      clearedThroughSequence: 0,
      recoveryGeneration: 0,
      expiresAt: toPrismaDateTime(new Date()),
      objectKey: exportKey,
    });
    const result = await requestAccountDeletion(input);
    expect(
      await prisma.orm.public.MessageIncognitoSessions.where({
        conversationId,
      }).first()
    ).toMatchObject({ endedByName: "Peer" });
    expect(
      await prisma.orm.public.Verification.select("identifier")
        .where({ value: userId })
        .all()
    ).toEqual([{ identifier: otherIdentifier }]);
    expect(
      await prisma.orm.public.PostMedia.where({ id: avatar.id }).first()
    ).toMatchObject({ userId: peer, key: denId });
    await expect(
      createDen({ creatorId: userId, memberIds: [peer], name: "Too late" })
    ).rejects.toThrow("active account");
    await expect(
      createCommunity({
        ownerId: userId,
        name: "Too late",
        description: "Test",
        topics: [],
        slug: `late${userId.slice(0, 8)}`,
      })
    ).rejects.toThrow("active account");
    const retainedExport = await requestChatExport(conversationId, peer, {
      includeMedia: false,
    });
    expect(retainedExport.status).toBe("pending");
    await clearChatHistory(conversationId, peer);
    const survivor = await prisma.orm.public.MessageConversationMembers.where({
      conversationId,
      userId: peer,
    }).first();
    expect(survivor?.clearedAt).toBeTruthy();
    expect(result.status).toBe("accepted");
    expect(
      await prisma.orm.public.CommunityChatOutbox.where({
        roomId: room.id,
      }).first()
    ).toMatchObject({ kind: "message.deleted" });
    expect(
      await prisma.orm.public.CommunityChatMessages.where({
        roomId: room.id,
      }).first()
    ).toMatchObject({ senderId: "sys-deleted", payload: {} });
    expect(
      await prisma.orm.public.Communities.where({ id: communityId }).first()
    ).toMatchObject({ ownerId: peer });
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
      await prisma.orm.public.AccountDeletionObjects.where({
        userId,
        key: userId,
      }).first()
    ).toMatchObject({ key: userId });
    await expect(
      processAccountDeletion(userId, () => Promise.reject(new Error("offline")))
    ).rejects.toThrow();
    const removed: string[] = [];
    await processAccountDeletion(userId, ({ key }) => {
      removed.push(key);
      return Promise.resolve();
    });
    expect(removed.toSorted()).toEqual(
      [userId, derivativeKey, exportKey].toSorted()
    );
    expect(
      await prisma.orm.public.Users.where({ id: userId }).first()
    ).toMatchObject({ email: null });
    await prisma.orm.public.AccountDeletionRequests.where({
      userId,
    }).updateFirst({
      purgeAt: toPrismaDateTime(new Date(0)),
    });
    const lateKey = `late-${userId}`;
    await prisma.orm.public.PostMediaDerivatives.create({
      mediaId: media.id,
      key: lateKey,
      kind: "thumbnail",
      mimeType: "image/jpeg",
      pipelineVersion: "v2",
    });
    await processAccountDeletion(userId);
    expect(
      await prisma.orm.public.AccountDeletionObjects.where({
        userId,
        key: lateKey,
      }).first()
    ).toBeTruthy();
    await processAccountDeletion(userId, ({ key }) => {
      removed.push(key);
      return Promise.resolve();
    });
    expect(removed).toContain(lateKey);
    expect(
      await prisma.orm.public.Users.where({ id: userId }).first()
    ).toBeNull();
    expect(
      await prisma.orm.public.Comments.where({ postId }).first()
    ).toMatchObject({ content: "Keep" });
    expect(
      await prisma.orm.public.CommunityChatRooms.where({ communityId }).first()
    ).toMatchObject({ creatorId: peer });
  } finally {
    await prisma.orm.public.Verification.where({
      value: userId,
    }).deleteAndCount();
    await prisma.orm.public.MessageConversations.where({
      id: denId,
    }).deleteAndCount();
    await prisma.orm.public.Communities.where({
      id: communityId,
    }).deleteAndCount();
    await prisma.orm.public.PostMedia.where((row) =>
      row.userId.in([peer, userId])
    ).deleteAndCount();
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
