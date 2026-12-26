"use server";

import {
  and,
  applyModerationPenalty,
  enqueuePostDeleted,
  getPostDataQuery,
  invalidateAuraSignals,
  mapPostData,
  invalidateCommunityPostAggregates,
  invalidateCommunityStats,
  POST_VIEWS_KEY_PREFIX,
  POST_VIEWS_SET,
  prisma,
  publishResponseDeleted,
  redis,
  RESPONSE_RECEIVED_POST_AURA,
  reverseExactAura,
} from "@asm/db";
import { revalidateTag } from "next/cache";

import { getSessionFromApi } from "@/lib/auth/session";
import {
  lockPostModeration,
  hasCasePostAction,
} from "@/lib/moderation/post-enforcement";
import { getModerationSystemUserId } from "@/lib/moderation/system-moderation-user";
import {
  flushNotificationEvents,
  newNotificationEvents,
  resetNotificationEvents,
} from "@/lib/notifications/deferred-events";

const MAX_CAS_ATTEMPTS = 8;

async function updatePostAuraWithCas(
  postId: string,
  delta: number,
  attemptsRemaining = MAX_CAS_ATTEMPTS
): Promise<void> {
  const post = await prisma.orm.public.Posts.select("aura")
    .where({ id: postId })
    .first();
  if (!post) {
    return;
  }
  const updated = await prisma.orm.public.Posts.where((candidate) =>
    and(candidate.id.eq(postId), candidate.aura.eq(post.aura))
  ).updateAndCount({ aura: post.aura + delta });
  if (updated === 1) {
    return;
  }
  if (attemptsRemaining <= 1) {
    throw new Error("Could not update post aura");
  }
  return updatePostAuraWithCas(postId, delta, attemptsRemaining - 1);
}

export interface PostModerationChanges {
  explicitContent?: boolean;
  moderated?: boolean;
}

// Aura docked from the author the first time their post is marked as
// moderated, applied through the ledger (applyModerationPenalty). The penalty
// is one-way: unmoderating restores the content but never refunds the aura.

// Admins can moderate any post; the author can flag their own. Both flags are
// reversible - a moderated post stays in the DB and can be restored, and the
// explicit gate can be lifted - so this is an update, never a delete. Marking a
// post as moderated also docks the author's aura (one-way) and notifies them.
export async function updatePostModeration(
  id: string,
  changes: PostModerationChanges
) {
  const session = await getSessionFromApi();

  if (!session?.user) {
    throw new Error("Unauthorized");
  }

  const post = await prisma.orm.public.Posts.select(
    "explicitContent",
    "id",
    "moderated",
    "userId"
  )
    .where({ id })
    .first();

  if (!post) {
    throw new Error("Post not found");
  }

  const isOwner = post.userId === session.user.id;
  const isAdmin = session.user.role === "admin";
  if (!isOwner && !isAdmin) {
    throw new Error("Unauthorized");
  }

  // Only the two moderation flags may ever be written by this action. Build a
  // fresh object from the known fields so stray/unknown client properties
  // (content, userId, aura, counters, isGust, ...) can never reach Prisma.
  const data: { explicitContent?: boolean; moderated?: boolean } = {};
  if (changes.explicitContent !== undefined) {
    data.explicitContent = changes.explicitContent;
  }
  if (changes.moderated !== undefined) {
    data.moderated = changes.moderated;
  }

  // Resolve the neutral system user once, before the transaction, so the
  // callback never performs redundant I/O.
  const systemUserId = await getModerationSystemUserId();

  // Each transition is confirmed by a conditional affected-row count inside the
  // transaction, so concurrent requests can never double-apply a transition
  // (two sessions unmoderating, or applying the same explicit flag, both derive
  // the stale pre-transaction state). Only the request whose conditional update
  // actually matched a row notifies and increments the unread counter.
  let confirmedModerated = false; // false -> true
  let confirmedUnmoderated = false; // true -> false
  let confirmedFlaggedExplicit = false; // false -> true
  let confirmedUnflaggedExplicit = false; // true -> false

  const notificationEvents = newNotificationEvents();
  const updated = await prisma.transaction(async (tx) => {
    resetNotificationEvents(notificationEvents);
    confirmedModerated = false;
    confirmedUnmoderated = false;
    confirmedFlaggedExplicit = false;
    confirmedUnflaggedExplicit = false;

    // Moderated transition: conditional on the current DB value.
    if (data.moderated !== undefined) {
      await lockPostModeration(tx, id);
      if (!data.moderated && (await hasCasePostAction(tx, id))) {
        throw new Error(
          "Resolve the safety decision before restoring this post."
        );
      }
      const flip = await tx.orm.public.Posts.where((candidate) =>
        and(candidate.id.eq(id), candidate.moderated.eq(!data.moderated))
      ).updateAndCount({ moderated: data.moderated });
      if (data.moderated) {
        confirmedModerated = flip === 1;
      } else {
        confirmedUnmoderated = flip === 1;
      }
    }

    // Explicit-content transition: conditional on the current DB value.
    if (data.explicitContent !== undefined) {
      await lockPostModeration(tx, id);
      if (
        !data.explicitContent &&
        (await hasCasePostAction(tx, id, "sensitive"))
      ) {
        throw new Error(
          "Resolve the safety decision before removing the sensitive label."
        );
      }
      const flip = await tx.orm.public.Posts.where((candidate) =>
        and(
          candidate.id.eq(id),
          candidate.explicitContent.eq(!data.explicitContent)
        )
      ).updateAndCount({ explicitContent: data.explicitContent });
      if (data.explicitContent) {
        confirmedFlaggedExplicit = flip === 1;
      } else {
        confirmedUnflaggedExplicit = flip === 1;
      }
    }

    const resultRow = await getPostDataQuery(tx.orm, session.user.id)
      .where({ id })
      .first();

    if (!resultRow) {
      throw new Error("Post not found");
    }
    const result = mapPostData(resultRow);

    // The moderation aura penalty is applied exactly once, on the transactionally
    // confirmed false->true transition, through the audited ledger writer.
    // Unmoderating never refunds it.
    if (confirmedModerated) {
      await applyModerationPenalty(tx, {
        actorId: session.user.id,
        postId: id,
        recipientId: post.userId,
      });
    }

    // Notify the author on every confirmed flag change. The notification is
    // issued by the neutral "Zeph" system account so the moderator stays
    // anonymous - even for self-moderation, so the author sees the moderation
    // in their bell.
    if (
      confirmedModerated ||
      confirmedUnmoderated ||
      confirmedFlaggedExplicit ||
      confirmedUnflaggedExplicit
    ) {
      const notification = await tx.orm.public.Notifications.select(
        "id",
        "recipientId"
      ).create({
        _type: "MODERATION",
        issuerId: systemUserId,
        postId: id,
        recipientId: post.userId,
      });
      notificationEvents.created.push({
        notificationId: notification.id,
        recipientId: notification.recipientId,
      });
    }

    return result;
  });

  flushNotificationEvents(notificationEvents, "moderation");

  if (confirmedModerated) {
    // Signal refresh after commit; failures only cost cache freshness.
    try {
      await invalidateAuraSignals([post.userId]);
    } catch (error) {
      console.error("Failed to invalidate aura signals:", error);
    }
  }

  // Expire the cached OG card + media rows so the moderation state is reflected
  // on share cards and media pages (read-your-own-writes).
  revalidateTag("og-post-card", { expire: 0 });
  revalidateTag("media-object", { expire: 0 });

  return updated;
}

export async function deletePost(id: string) {
  const session = await getSessionFromApi();

  if (!session?.user) {
    throw new Error("Unauthorized");
  }

  const post = await prisma.orm.public.Posts.select("userId")
    .where({ id })
    .first();

  if (!post) {
    throw new Error("Post not found");
  }

  if (post.userId !== session.user.id) {
    throw new Error("Unauthorized");
  }

  // Capture every attachment's storage keys BEFORE deletion: the Prisma
  // client removes attachment rows during post.delete (emulated referential
  // action), so neither ids nor object keys can be discovered afterwards and
  // the cleanup worker would leak every S3 object.
  const attachedMedia = await prisma.orm.public.PostMedia.select(
    "id",
    "key",
    "originalKey",
    "publishedKey",
    "thumbnailKey"
  )
    .include("postMediaDerivatives", (derivative) => derivative.select("key"))
    .where({ postId: id })
    .all();
  const attachedMediaIds = attachedMedia.map((m) => m.id);
  const attachedObjectKeys = [
    ...new Set(
      attachedMedia.flatMap((m) => [
        m.key,
        m.originalKey,
        m.publishedKey,
        m.thumbnailKey,
        ...m.postMediaDerivatives.map((d) => d.key),
      ])
    ),
  ].filter((key): key is string => Boolean(key && key.length > 0));

  let reversedAuraCount = 0;
  const deletedPost = await prisma.transaction(async (tx) => {
    // Reversing creation and bonus aura prevents create-delete farming loops.
    const creationLogs = await tx.orm.public.AuraLogs.select(
      "amount",
      "id",
      "_type"
    )
      .where((log) =>
        and(
          log.amount.gt(0),
          log.postId.eq(id),
          log._type.in([
            "POST_CREATION",
            "POST_ATTACHMENT_BONUS",
            "HN_SHARE_BONUS",
          ]),
          log.userId.eq(session.user.id)
        )
      )
      .all();

    for (const log of creationLogs) {
      // oxlint-disable-next-line no-await-in-loop -- each award reversal writes to the user ledger strictly in sequence
      await reverseExactAura(tx, {
        issuerId: session.user.id,
        openAmount: log.amount,
        postId: id,
        recipientId: session.user.id,
        targetUserId: session.user.id,
        type: log._type,
      });
      reversedAuraCount += 1;
    }

    // Unlink any remaining aura logs from this post before deletion so foreign
    // key constraints stay valid while preserving audit history.
    await tx.orm.public.AuraLogs.where((log) =>
      log.postId.eq(id)
    ).updateAndCount({
      postId: null,
    });

    const deletedRow = await getPostDataQuery(tx.orm, session.user.id)
      .where({ id })
      .first();
    if (!deletedRow) {
      throw new Error("Post not found");
    }
    const mappedDeletedPost = mapPostData(deletedRow);
    await tx.orm.public.Posts.where({ id }).deleteFirst();
    return mappedDeletedPost;
  });

  if (reversedAuraCount > 0) {
    try {
      await invalidateAuraSignals([session.user.id]);
    } catch (error) {
      console.error("Failed to invalidate aura signals:", error);
    }
  }

  try {
    await Promise.all([
      redis.srem(POST_VIEWS_SET, id),
      redis.del(`${POST_VIEWS_KEY_PREFIX}${id}`),
    ]);
  } catch (error) {
    console.error("Error cleaning up Redis cache for deleted post:", error);
  }

  // The worker deletes the post's media storage objects directly from the
  // pre-captured keys (rows are already gone by the time this job runs).
  try {
    await enqueuePostDeleted(id, {
      mediaIds: attachedMediaIds,
      objectKeys: attachedObjectKeys,
    });
  } catch (error) {
    console.error("Failed to enqueue post-deleted event:", error);
  }

  // Expire the cached OG card + media rows immediately so a deleted post's
  // share card and media URLs stop being served (read-your-own-writes).
  revalidateTag("og-post-card", { expire: 0 });
  revalidateTag("media-object", { expire: 0 });

  // If the deleted post was a response, drop it from open threads live (keyed
  // on the thread root so every viewer of the post gets it) and refund the
  // parent's response count on every connected client.
  if (deletedPost.rootPostId) {
    try {
      await publishResponseDeleted(deletedPost.rootPostId, deletedPost);
    } catch (error) {
      console.error("Failed to publish response-deleted event:", error);
    }
  }

  // A deleted community post changes the community's aggregate aura and post
  // count, so drop the cached stats so the sidebar reflects it on the next read.
  // The global post-derived aggregates (hero totals, top-by-aura) move too.
  if (deletedPost.communityId) {
    try {
      await Promise.all([
        invalidateCommunityStats(deletedPost.communityId),
        invalidateCommunityPostAggregates(),
      ]);
    } catch (error) {
      console.error("Failed to invalidate community stats:", error);
    }
  }

  if (
    deletedPost.parentPostId &&
    deletedPost.parentPost &&
    deletedPost.parentPost.userId !== session.user.id
  ) {
    try {
      await updatePostAuraWithCas(
        deletedPost.parentPostId,
        -RESPONSE_RECEIVED_POST_AURA
      );
    } catch (error) {
      console.error(
        "Failed to decrement parent post aura on response deletion:",
        error
      );
    }
  }

  const { publishFeedChange } = await import("@/lib/posts/publish-feed-change");
  void publishFeedChange();
  return deletedPost;
}
