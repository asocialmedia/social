"use server";

import { randomUUID } from "node:crypto";

import type { CreatePostInput } from "@asm/auth/validation";
import { createGustSchema, createPostSchema } from "@asm/auth/validation";
import {
  externalTargetHidden,
  and,
  hasSafetyRestriction,
  visibleAccount,
  communityVisibilityWhere,
  applyFlatAward,
  ATTACHMENT_BONUSES,
  cancelMediaCleanup,
  COMMENT_RECEIVED_AURA,
  enqueueMediaAnalyze,
  enqueuePostAnalyze,
  enqueueNotificationCreated,
  enqueueShitposterCheck,
  getPostDataQuery,
  HN_SHARE_BONUS_AURA,
  invalidateAuraSignals,
  invalidateCommunityPostAggregates,
  invalidateCommunityStats,
  invalidateFypProfile,
  MENTION_RECEIVED_AURA,
  mapPostData,
  notifyCommunitySubscribers,
  POST_CREATION_AURA,
  POST_CREATION_MAX_AURA,
  postViewsCache,
  prisma,
  publishResponseCreated,
  RESPONSE_RECEIVED_AURA,
  RESPONSE_RECEIVED_POST_AURA,
  schedulePublishedNotificationCleanup,
  tagCache,
  retainExternalResponse,
} from "@asm/db";
import type { PrismaTransaction } from "@asm/db";
import { CLAIMABLE_STATUSES, MAX_POST_ATTACHMENTS } from "@asm/media";
import type { BlueskyDelivery, ExternalPost } from "@asm/protocols/contracts";
import { outlets } from "@asm/ui/lib/world-stories";
import { siteConfig } from "@asm/ui/meta/site";
import { revalidateTag } from "next/cache";

import { resolvePostEmbeds } from "@/lib/link-embeds/server";
import {
  EMBED_DESCRIPTION_MAX_LENGTH,
  EMBED_TITLE_MAX_LENGTH,
  MAX_POST_EMBEDS,
  sanitizeEmbedUrl,
} from "@/lib/link-embeds/shared";
import { requireOpenReplies } from "@/lib/moderation/post-enforcement";
import { getModerationSystemUserId } from "@/lib/moderation/system-moderation-user";
import {
  flushNotificationEvents,
  newNotificationEvents,
} from "@/lib/notifications/deferred-events";
import { recordPostViews } from "@/lib/posts/record-views";
import {
  recordRecommendationInteraction,
  recordExternalResponseInteraction,
} from "@/lib/recommendations/record-event";
import { getPostUrl } from "@/lib/seo/seo";
import { profilePath } from "@/lib/users/profile-path";

// Creation rewards come from the aura economy config - the single tuning
// surface for every aura constant (see packages/db/src/aura/config.ts).
const AURA_REWARDS = {
  ATTACHMENTS: ATTACHMENT_BONUSES,
  BASE_POST: POST_CREATION_AURA,
  HN_SHARE: HN_SHARE_BONUS_AURA,
  MAX_TOTAL: POST_CREATION_MAX_AURA,
};
const MAX_CAS_ATTEMPTS = 8;

async function runSequentially<T>(
  values: readonly T[],
  operation: (value: T) => Promise<unknown>,
  index = 0
): Promise<void> {
  if (index >= values.length) {
    return;
  }
  const value = values[index] as T;
  await operation(value);
  return runSequentially(values, operation, index + 1);
}

async function updatePostAuraWithCas(
  tx: PrismaTransaction,
  postId: string,
  delta: number,
  attemptsRemaining = MAX_CAS_ATTEMPTS
): Promise<void> {
  const post = await tx.orm.public.Posts.select("aura")
    .where({ id: postId })
    .first();
  if (!post) {
    return;
  }
  const updated = await tx.orm.public.Posts.where((candidate) =>
    and(candidate.id.eq(postId), candidate.aura.eq(post.aura))
  ).updateAndCount({ aura: post.aura + delta });
  if (updated === 1) {
    return;
  }
  if (attemptsRemaining <= 1) {
    throw new Error("Could not update post aura");
  }
  return updatePostAuraWithCas(tx, postId, delta, attemptsRemaining - 1);
}

type AttachmentType = "IMAGE" | "VIDEO" | "AUDIO";

// Fire-and-forget wrapper so post creation never blocks on the badge check
// enqueue; failures are logged, never surfaced to the author.
async function enqueueShitposterCheckSafely(userId: string) {
  try {
    await enqueueShitposterCheck(userId);
  } catch (error) {
    console.error("Failed to enqueue shitposter check:", error);
  }
}

// Same fire-and-forget contract for the notification fan-out: a queue hiccup
// costs a stale badge/push, never the publish.
async function enqueueNotificationSafely(
  recipientId: string,
  notificationId?: string
) {
  try {
    await enqueueNotificationCreated(recipientId, notificationId);
  } catch (error) {
    console.error("Failed to enqueue notification created event:", error);
  }
}

async function calculateAuraReward(mediaIds: string[], hasHnStory: boolean) {
  let totalAura = hasHnStory
    ? AURA_REWARDS.BASE_POST + AURA_REWARDS.HN_SHARE
    : AURA_REWARDS.BASE_POST;

  if (!mediaIds.length) {
    return totalAura;
  }

  const mediaItems = await prisma.orm.public.PostMedia.select("id", "_type")
    .where((media) => media.id.in(mediaIds))
    .all();

  const typeCount: Record<AttachmentType, number> = {
    AUDIO: 0,
    IMAGE: 0,
    VIDEO: 0,
  };

  for (const item of mediaItems) {
    const type = item._type as AttachmentType;
    if (type in typeCount) {
      typeCount[type] += 1;
    }
  }

  for (const [type, count] of Object.entries(typeCount)) {
    if (count > 0) {
      const config = AURA_REWARDS.ATTACHMENTS[type as AttachmentType];
      const baseReward = config.base;
      const bonusReward = Math.min(count * config.perItem, config.max);
      totalAura += baseReward + bonusReward;
    }
  }

  return Math.min(totalAura, AURA_REWARDS.MAX_TOTAL);
}

export async function submitPost(input: CreatePostInput) {
  try {
    console.log("Checking session for post submission...");
    const { getSessionFromApi } = await import("@/lib/auth/session");
    const sessionData = await getSessionFromApi();
    console.log("Session check:", {
      hasSession: !!sessionData,
      hasUser: !!sessionData?.user,
    });

    if (!sessionData?.user) {
      console.error("Session check failed - user not authenticated");
      throw new Error(
        "You are not logged in. Please log in again to submit your post."
      );
    }
    console.log("Session validated, proceeding with post submission");

    const isResponse = Boolean(input.parentPostId || input.externalParentUri);
    // Responses are always fleets: a gust carries a single vertical video,
    // which has no thread meaning. A crafted isGust+parentPostId payload is
    // coerced to a fleet rather than trusted.
    const parsed = (
      input.isGust && !isResponse ? createGustSchema : createPostSchema
    ).parse({
      blueskyDid: input.blueskyDid,
      communityId: input.communityId,
      communitySharePostId: input.communitySharePostId,
      content: input.content,
      dismissedEmbedUrls: input.dismissedEmbedUrls ?? [],
      externalParentUri: input.externalParentUri,
      hnStory: input.hnStory,
      worldStory: input.worldStory,
      isGust: isResponse ? false : (input.isGust ?? false),
      mediaIds: input.mediaIds || [],
      mentions: input.mentions || [],
      parentPostId: input.parentPostId,
      tags: input.tags || [],
    });
    const validatedInput: CreatePostInput = parsed;
    if (
      await hasSafetyRestriction(sessionData.user.id, [
        isResponse ? "restrictComments" : "restrictPosting",
        ...(validatedInput.communityId || validatedInput.communitySharePostId
          ? ["restrictCommunity" as const]
          : []),
      ])
    ) {
      throw new Error("Posting is temporarily restricted. See Account status.");
    }
    if (
      validatedInput.externalParentUri &&
      (validatedInput.parentPostId ||
        validatedInput.communityId ||
        validatedInput.communitySharePostId ||
        validatedInput.hnStory)
    ) {
      throw new Error("A response can only have one source post");
    }
    let externalParent: ExternalPost | undefined;
    if (validatedInput.externalParentUri) {
      const { consumeProtocolBudget } = await import("@/lib/protocols/gateway");
      const { consumeExternalCreationBudget } =
        await import("@/lib/protocols/budget");
      const { readBlueskyPosts } = await import("@/lib/protocols/service");
      await consumeProtocolBudget(sessionData.user.id, "feedback", true);
      await consumeExternalCreationBudget(sessionData.user.id);
      const uri = validatedInput.externalParentUri;
      const { mastodonPostId } = await import("@asm/protocols/discovery");
      const mastodon = mastodonPostId.safeParse(uri).success;
      const signal = AbortSignal.timeout(15_000);
      if (mastodon) {
        const { readMastodonResource } =
          await import("@/lib/protocols/mastodon-service");
        const result = await readMastodonResource(
          { kind: "status", uri },
          signal
        );
        if (result.post?.id === uri && result.post.source === "mastodon") {
          externalParent = result.post;
        }
      } else {
        const posts = await readBlueskyPosts([uri], signal, randomUUID());
        externalParent = posts.find((post) => post.id === uri);
      }
      if (
        !externalParent ||
        (await externalTargetHidden(externalParent.id)) ||
        (await prisma.orm.public.ExternalBlocks.where({
          authorDid: externalParent.author.id,
          userId: sessionData.user.id,
        }).first())
      ) {
        throw new Error(
          `The ${mastodon ? "Mastodon" : "Bluesky"} post is unavailable. Your draft has been kept.`
        );
      }
    }

    // Community authorization is checked BEFORE the transaction: publishing
    // into a community requires an ACTIVE membership (owner/moderator/member),
    // and a reshare must point at a post that actually lives in a community.
    let communityId: string | null = null;
    if (validatedInput.communityId) {
      const community = await prisma.orm.public.Communities.select("id")
        .where({ id: validatedInput.communityId })
        .first();
      if (!community) {
        throw new Error("That community does not exist");
      }
      const membership = await prisma.orm.public.CommunityMembers.select(
        "status"
      )
        .where((member) =>
          and(
            member.communityId.eq(community.id),
            member.userId.eq(sessionData.user.id)
          )
        )
        .first();
      if (membership?.status !== "ACTIVE") {
        throw new Error("Join this community before posting in it");
      }
      communityId = community.id;
    }

    // A reshare must reference a real community post. The source's community
    // is captured so the side row stays correct even if the source is later
    // detached from the community.
    let communityShare: { communityId: string; sourcePostId: string } | null =
      null;
    if (validatedInput.communitySharePostId) {
      const source = await prisma.orm.public.Posts.select("communityId", "id")
        .where((row) =>
          and(
            row.id.eq(validatedInput.communitySharePostId ?? ""),
            row.moderated.eq(false),
            communityVisibilityWhere(sessionData.user.id)(row)
          )
        )
        .first();
      if (!source?.communityId) {
        throw new Error("That post is not from a community");
      }
      communityShare = {
        communityId: source.communityId,
        sourcePostId: source.id,
      };
    }

    // Link embeds resolve before the transaction: cache-first (the composer
    // preview warmed Redis moments ago), bounded by a wall-clock budget so a
    // slow origin can never stall publishing. Dismissal is only honored for
    // URLs actually present in the content, so a crafted payload cannot
    // preload arbitrary cache entries.
    const dismissedEmbedUrls = new Set(
      (validatedInput.dismissedEmbedUrls ?? []).slice(0, MAX_POST_EMBEDS)
    );
    const resolvedEmbeds = validatedInput.content
      ? await resolvePostEmbeds(validatedInput.content, dismissedEmbedUrls)
      : [];
    const { worldStory } = validatedInput;
    const worldUrl = worldStory ? sanitizeEmbedUrl(worldStory.url) : null;
    const worldEmbed =
      worldStory && worldUrl
        ? {
            description: worldStory.summary
              ? worldStory.summary.slice(0, EMBED_DESCRIPTION_MAX_LENGTH)
              : null,
            imageUrl: worldStory.image
              ? sanitizeEmbedUrl(worldStory.image)
              : null,
            siteName: outlets[worldStory.source],
            title: worldStory.title.slice(0, EMBED_TITLE_MAX_LENGTH),
            type: "link" as const,
            url: worldUrl,
            videoAuthor: null,
            videoId: null,
            worldAuthor: worldStory.author ?? null,
            worldComments: worldStory.comments ?? null,
            worldDiscussion: worldStory.discussion
              ? sanitizeEmbedUrl(worldStory.discussion)
              : null,
            worldKey: worldStory.key ?? null,
            worldPoints: worldStory.points ?? null,
            worldPublished: worldStory.published ?? null,
            worldSource: worldStory.source,
          }
        : null;
    const embeds = worldEmbed
      ? [
          worldEmbed,
          ...resolvedEmbeds.filter((embed) => embed.url !== worldEmbed.url),
        ].slice(0, MAX_POST_EMBEDS)
      : resolvedEmbeds;
    // Prisma's Json input needs its own JSON value type; a round-trip gives
    // a plain, index-signature-shaped payload without any assertion on the
    // embed objects themselves.
    const embedsJson =
      embeds.length > 0
        ? embeds.map((embed) => ({
            description: embed.description ?? null,
            imageUrl: embed.imageUrl ?? null,
            siteName: embed.siteName ?? null,
            title: embed.title,
            type: embed.type,
            url: embed.url,
            videoAuthor: embed.videoAuthor ?? null,
            videoId: embed.videoId ?? null,
            ...("worldSource" in embed && embed.worldSource
              ? {
                  worldAuthor: embed.worldAuthor ?? null,
                  worldComments: embed.worldComments ?? null,
                  worldDiscussion: embed.worldDiscussion ?? null,
                  worldKey: embed.worldKey ?? null,
                  worldPoints: embed.worldPoints ?? null,
                  worldPublished: embed.worldPublished ?? null,
                  worldSource: embed.worldSource,
                }
              : {}),
          }))
        : undefined;

    const auraReward = await calculateAuraReward(
      validatedInput.mediaIds,
      !!parsed.hnStory
    );

    let publishedNotificationId: string | undefined;
    // Subscribers who received a FRESH community-post notification row inside
    // the transaction. Only these need an unread-counter bump afterward; a row
    // that was folded in place was already unread.
    let communityNotifyNotifications: {
      id: string;
      recipientId: string;
    }[] = [];

    // Reply and mention notification events wait for the commit (see
    // lib/notifications/deferred-events.ts).
    const notificationEvents = newNotificationEvents();
    const newPost = await prisma.transaction(async (tx) => {
      // Server-side hard stop matching the composer's client cap: a crafted
      // request bypassing the UI must not publish more than the contract
      // allows.
      if (validatedInput.mediaIds.length > MAX_POST_ATTACHMENTS) {
        throw new Error(
          `A post can hold at most ${MAX_POST_ATTACHMENTS} attachments`
        );
      }
      // Attachments must be owned by the caller and unclaimed: a crafted
      // mediaId could otherwise drag another user's comment attachment (or an
      // owner-only draft) into a public post, and the post-deletion worker
      // would then permanently delete the victim's storage objects. Mirrors
      // the ownership validation the comment flow already applies.
      if (validatedInput.mediaIds.length > 0) {
        const attachedMedia = await tx.orm.public.PostMedia.select(
          "commentId",
          "id",
          "messageConversationId",
          "postId",
          "status",
          "userId"
        )
          .where((media) => media.id.in(validatedInput.mediaIds))
          .all();
        const foundIds = new Set(attachedMedia.map((m) => m.id));
        const allOwnedUnclaimedAndClaimable =
          attachedMedia.length === validatedInput.mediaIds.length &&
          validatedInput.mediaIds.every(
            (id) =>
              foundIds.has(id) &&
              attachedMedia.some(
                (m) =>
                  m.id === id &&
                  m.userId === sessionData.user.id &&
                  m.postId === null &&
                  m.commentId === null &&
                  m.messageConversationId === null &&
                  // Rejected, deleted, and failed media can never ride into
                  // a post; claimable statuses come from the pipeline
                  // contract so serving gates and this check cannot drift.
                  CLAIMABLE_STATUSES.includes(m.status)
              )
          );
        if (!allOwnedUnclaimedAndClaimable) {
          throw new Error("One or more attachments are invalid");
        }
      }

      if (validatedInput.mentions.length > 0) {
        // Self-mentions are dropped server-side: a crafted request could
        // otherwise farm MENTION_RECEIVED aura (and self-notifications) by
        // naming the author's own account, even though the UI never offers
        // that option.
        const validUsers = await tx.orm.public.Users.select("id")
          .where((user) =>
            and(
              user.id.in(validatedInput.mentions),
              visibleAccount(sessionData.user.id)(user)
            )
          )
          .all();

        const validUserIds = new Set(validUsers.map((u) => u.id));
        validatedInput.mentions = validatedInput.mentions.filter(
          (id) => id !== sessionData.user.id && validUserIds.has(id)
        );
      }

      // Resolve the response target inside the transaction so the parent
      // cannot be deleted between validation and the insert. rootPostId is the
      // thread's top-level POST (set for every response, so it marks a post as
      // a response even after its parent is gone); threadTopId is the thread's
      // top-level RESPONSE (null for a direct response) and is the pagination
      // anchor the responses API groups on.
      let parentPost: {
        aura: number;
        id: string;
        moderated: boolean;
        parentPostId: string | null;
        rootPostId: string | null;
        threadTopId: string | null;
        userId: string;
      } | null = null;
      let rootPostId: string | null = null;
      let threadTopId: string | null = null;
      let threadRootAuthorId: string | null = null;
      if (validatedInput.parentPostId) {
        parentPost = await tx.orm.public.Posts.select(
          "aura",
          "id",
          "moderated",
          "parentPostId",
          "rootPostId",
          "threadTopId",
          "userId"
        )
          .where((row) =>
            and(
              row.id.eq(validatedInput.parentPostId ?? ""),
              communityVisibilityWhere(sessionData.user.id)(row)
            )
          )
          .first();
        if (!parentPost) {
          throw new Error("The post you're responding to no longer exists");
        }
        if (parentPost.moderated) {
          throw new Error("That post is no longer available to respond to");
        }
        await requireOpenReplies(tx, parentPost.id, sessionData.user.id);
        if (parentPost.parentPostId === null) {
          // Direct response to a top-level post: this node is the thread's
          // first level, so there is no higher response to group under.
          rootPostId = parentPost.id;
          threadTopId = null;
          threadRootAuthorId = parentPost.userId;
        } else {
          rootPostId = parentPost.rootPostId ?? parentPost.parentPostId;
          threadTopId = parentPost.threadTopId ?? parentPost.id;
          const threadRoot = rootPostId
            ? await tx.orm.public.Posts.select("userId")
                .where({ id: rootPostId })
                .first()
            : null;
          threadRootAuthorId = threadRoot?.userId ?? null;
        }
      }

      // Atomically claim the attachments for THIS post: the ownership
      // pre-check above is a read that two concurrent post creations could
      // both pass, and a plain connect would then let the second write
      // silently steal Media.postId. The post row is created FIRST so its id
      // exists inside this transaction - Media.postId carries a
      // non-deferrable FK, so claiming before the row exists would abort
      // every post with attachments. The conditional updateMany still only
      // matches unclaimed rows owned by the caller; a count mismatch means
      // another transaction won the race and this post creation aborts (the
      // claim rolls back with the transaction).
      const postId = crypto.randomUUID();
      const externalParentId = externalParent
        ? await retainExternalResponse(tx, externalParent, sessionData.user.id)
        : null;
      const post = await tx.orm.public.Posts.create({
        aura: 0,
        communityId,
        content: validatedInput.content,
        embedding: [],
        embeds: embedsJson,
        externalParentId,
        id: postId,
        isGust: validatedInput.isGust ?? false,
        parentPostId: parentPost?.id ?? null,
        rootPostId,
        semanticTags: [
          ...new Set(
            validatedInput.tags.map((tagName) => tagName.toLowerCase())
          ),
        ],
        threadTopId,
        userId: sessionData.user.id,
      });

      await runSequentially(validatedInput.mentions, async (userId) => {
        await tx.orm.public.Mentions.create({ postId: post.id, userId });
      });

      await runSequentially(validatedInput.tags, async (tagName) => {
        const normalizedTagName = tagName.toLowerCase();
        let tag = await tx.orm.public.Tag.select("id")
          .where({ name: normalizedTagName })
          .first();
        if (!tag) {
          tag = await tx.orm.public.Tag.create({
            id: randomUUID(),
            name: normalizedTagName,
          });
        }
        await tx.orm.public.PostToTag.create({
          a: post.id,
          b: tag.id,
        });
      });

      if (validatedInput.mediaIds.length > 0) {
        const claim = await tx.orm.public.PostMedia.where((media) =>
          and(
            media.commentId.isNull(),
            media.id.in(validatedInput.mediaIds),
            media.messageConversationId.isNull(),
            media.postId.isNull(),
            media.status.in([...CLAIMABLE_STATUSES]),
            media.userId.eq(sessionData.user.id)
          )
        ).updateAndCount({ postId });
        if (claim !== validatedInput.mediaIds.length) {
          throw new Error("One or more attachments are invalid");
        }
      }

      // Publish confirmation from Zeph, the platform persona: lands in the
      // author's notifications the moment their fleet/gust goes live. Same
      // transaction as the post row so a confirmed post always has its
      // receipt.
      const zephUserId = await getModerationSystemUserId();
      const publishedNotification = await tx.orm.public.Notifications.select(
        "id",
        "recipientId"
      ).create({
        _type: "PUBLISHED",
        issuerId: zephUserId,
        postId: post.id,
        recipientId: sessionData.user.id,
      });
      publishedNotificationId = publishedNotification.id;
      notificationEvents.created.push({
        notificationId: publishedNotification.id,
        recipientId: publishedNotification.recipientId,
      });

      // Notify the author of the post being responded to, plus the author of
      // the thread's root post (when different), deduped and never self. The
      // postId points at the RESPONSE so the notification deep-links to it.
      if (parentPost) {
        // Responses are high-signal engagement: award aura to the parent post and its author
        // when responded to by another user (self-responses never award aura).
        if (parentPost.userId !== sessionData.user.id) {
          await updatePostAuraWithCas(
            tx,
            parentPost.id,
            RESPONSE_RECEIVED_POST_AURA
          );

          await applyFlatAward(tx, {
            actorId: sessionData.user.id,
            baseAmount: RESPONSE_RECEIVED_AURA,
            now: new Date(),
            postId: parentPost.id,
            recipientId: parentPost.userId,
            subjectToDailyCap: true,
            type: "COMMENT_RECEIVED",
          });
        }

        if (
          threadRootAuthorId &&
          threadRootAuthorId !== sessionData.user.id &&
          threadRootAuthorId !== parentPost.userId
        ) {
          await applyFlatAward(tx, {
            actorId: sessionData.user.id,
            baseAmount: COMMENT_RECEIVED_AURA,
            now: new Date(),
            postId: rootPostId,
            recipientId: threadRootAuthorId,
            subjectToDailyCap: true,
            type: "COMMENT_RECEIVED",
          });
        }

        const replyRecipients = new Set<string>();
        if (parentPost.userId !== sessionData.user.id) {
          replyRecipients.add(parentPost.userId);
        }
        if (
          threadRootAuthorId &&
          threadRootAuthorId !== sessionData.user.id &&
          threadRootAuthorId !== parentPost.userId
        ) {
          replyRecipients.add(threadRootAuthorId);
        }
        const replyRecipientIds = [...replyRecipients];
        const replyNotifications = await Promise.all(
          replyRecipientIds.map((recipientId) =>
            tx.orm.public.Notifications.select("id", "recipientId").create({
              _type: "REPLY",
              issuerId: sessionData.user.id,
              postId: post.id,
              recipientId,
            })
          )
        );
        for (const notification of replyNotifications) {
          notificationEvents.created.push({
            notificationId: notification.id,
            recipientId: notification.recipientId,
          });
        }
      }

      if (parsed.hnStory) {
        await tx.orm.public.HnStoryShares.create({
          by: parsed.hnStory.by,
          descendants: parsed.hnStory.descendants,
          postId: post.id,
          score: parsed.hnStory.score,
          storyId: parsed.hnStory.storyId,
          time: parsed.hnStory.time,
          title: parsed.hnStory.title,
          url: parsed.hnStory.url || null,
        });
      }

      // Reshare of a community post onto the global feed: the new post owns
      // its own media, and this side row records the source for attribution.
      if (communityShare) {
        await tx.orm.public.CommunityPostShares.create({
          communityId: communityShare.communityId,
          postId: post.id,
          sourcePostId: communityShare.sourcePostId,
        });
      }

      // A native community post notifies the community's subscribers, batched
      // into one rolling row per reader. Runs in the same transaction so a
      // rolled-back publish leaves no notification behind.
      if (communityId) {
        communityNotifyNotifications = await notifyCommunitySubscribers(tx, {
          authorId: sessionData.user.id,
          communityId,
          postId: post.id,
        });
      }

      if (validatedInput.mentions.length > 0) {
        const mentionNotifications = await Promise.all(
          validatedInput.mentions.map(async (userId) => {
            const notification = await tx.orm.public.Notifications.select(
              "id",
              "recipientId"
            ).create({
              _type: "MENTION",
              issuerId: sessionData.user.id,
              postId: post.id,
              recipientId: userId,
            });

            // Being mentioned pays the mentioned user a flat award, unique
            // per (post, user) by the Mention table and subject to their
            // daily cap so mass-mention spam stays bounded.
            await applyFlatAward(tx, {
              actorId: sessionData.user.id,
              baseAmount: MENTION_RECEIVED_AURA,
              now: new Date(),
              postId: post.id,
              recipientId: userId,
              subjectToDailyCap: true,
              type: "MENTION_RECEIVED",
            });
            return notification;
          })
        );

        for (const notification of mentionNotifications) {
          notificationEvents.created.push({
            notificationId: notification.id,
            recipientId: notification.recipientId,
          });
        }
      }

      // Creation income is flat but daily-cap subject, so posting farms are
      // bounded. Sequential calls inside this transaction see each other's
      // income, so the cap applies cumulatively across base + bonuses.
      await applyFlatAward(tx, {
        actorId: sessionData.user.id,
        baseAmount: AURA_REWARDS.BASE_POST,
        now: new Date(),
        postId: post.id,
        recipientId: sessionData.user.id,
        subjectToDailyCap: true,
        type: "POST_CREATION",
      });

      if (parsed.hnStory) {
        await applyFlatAward(tx, {
          actorId: sessionData.user.id,
          baseAmount: AURA_REWARDS.HN_SHARE,
          now: new Date(),
          postId: post.id,
          recipientId: sessionData.user.id,
          subjectToDailyCap: true,
          type: "HN_SHARE_BONUS",
        });
      }

      const attachmentBonus =
        auraReward -
        AURA_REWARDS.BASE_POST -
        (parsed.hnStory ? AURA_REWARDS.HN_SHARE : 0);
      if (attachmentBonus > 0) {
        await applyFlatAward(tx, {
          actorId: sessionData.user.id,
          baseAmount: attachmentBonus,
          now: new Date(),
          postId: post.id,
          recipientId: sessionData.user.id,
          subjectToDailyCap: true,
          type: "POST_ATTACHMENT_BONUS",
        });
      }

      const completePostRow = await getPostDataQuery(
        tx.orm,
        sessionData.user.id
      )
        .where({ id: post.id })
        .first();
      if (!completePostRow) {
        throw new Error("Created post not found");
      }
      return mapPostData(completePostRow);
    });

    // Only expire ownership after the attachment claim commits. This helper is
    // shared by Server Actions and native API routes, so use route-safe expiry.
    if (validatedInput.mediaIds.length > 0) {
      revalidateTag("media-object", { expire: 0 });
    }

    // A new community post changes the community's aggregate aura and the
    // global post-derived aggregates (hero totals, top-by-aura), so drop both
    // caches so the sidebar and discover hero reflect it on the next read. Best
    // effort: a cache miss only means a stale count for a minute.
    if (communityId) {
      try {
        await Promise.all([
          invalidateCommunityStats(communityId),
          invalidateCommunityPostAggregates(),
        ]);
      } catch (error) {
        console.error("Failed to invalidate community stats:", error);
      }
    }

    // Committed: reply and mention events can reach the worker now.
    flushNotificationEvents(notificationEvents, "post");

    // Bump the unread badge for each subscriber who got a new notification row.
    // Post-commit and best-effort, like the other fan-out events: a queue
    // hiccup costs a stale badge, never the publish.
    for (const notification of communityNotifyNotifications) {
      void enqueueNotificationSafely(notification.recipientId, notification.id);
    }

    // The media is now attached to a post, so the abandoned-upload cleanup jobs must not delete it.
    try {
      await enqueuePostAnalyze(newPost.id);
    } catch (error) {
      console.error("Failed to enqueue post classification", error);
    }

    // Enqueue media analyze only AFTER the transaction commits so a rollback does not leave an orphan job.
    for (const mediaId of validatedInput.mediaIds) {
      // oxlint-disable-next-line promise/prefer-await-to-then, promise/prefer-await-to-callbacks
      void cancelMediaCleanup(mediaId).catch((error: unknown) => {
        console.error("Failed to cancel media cleanup", error);
      });
      // oxlint-disable-next-line promise/prefer-await-to-then, promise/prefer-await-to-callbacks
      void enqueueMediaAnalyze(mediaId).catch((error: unknown) => {
        console.error("Failed to enqueue media analysis", error);
      });
    }

    // Schedule cleanup of Zeph's publish confirmation notification after 15 minutes.
    if (publishedNotificationId) {
      void (async () => {
        try {
          await schedulePublishedNotificationCleanup(publishedNotificationId);
        } catch (error: unknown) {
          console.error(
            "Failed to schedule published notification cleanup:",
            error
          );
        }
      })();
    }

    // Signal refresh after commit; failures only cost cache freshness.
    // Mentioned users earned aura too, so their signals refresh in the same
    // call.
    const signalUserIds = new Set([sessionData.user.id]);
    for (const userId of validatedInput.mentions) {
      signalUserIds.add(userId);
    }
    if (newPost?.parentPost?.userId) {
      signalUserIds.add(newPost.parentPost.userId);
    }
    try {
      await invalidateAuraSignals([...signalUserIds]);
    } catch (error) {
      console.error("Failed to invalidate aura signals:", error);
    }

    // A new response fans out to everyone viewing the thread. The channel is
    // keyed on the thread ROOT (not the immediate parent) so nested responses
    // reach every viewer of the post, and the responder's own engagement
    // should shape their next For-You load.
    if (newPost?.parentPostId && newPost.rootPostId) {
      try {
        await publishResponseCreated(newPost.rootPostId, newPost);
      } catch (error) {
        console.error("Failed to publish response event:", error);
      }
      void invalidateFypProfile(sessionData.user.id);
      void recordRecommendationInteraction({
        eventType: "COMMENT",
        postId: newPost.parentPostId,
        userId: sessionData.user.id,
      });
    }

    if (newPost && externalParent) {
      void recordExternalResponseInteraction(
        sessionData.user.id,
        externalParent
      );
    }

    // IndexNow: fire-and-forget so Bing/Yandex discover the URL same-day.
    // Never block the response on network; swallow errors.
    if (newPost) {
      const postUrl = getPostUrl(newPost);
      const authorUrl = `${siteConfig.url}${profilePath(sessionData.user.username ?? sessionData.user.id)}`;
      void (async () => {
        try {
          const { submitManyToIndexNow } = await import("@/lib/seo/indexnow");
          // Submit the post + author profile + first hashtag page if any
          const urls = [postUrl, authorUrl];
          const firstTag = (newPost as { tags?: { name: string }[] }).tags?.[0]
            ?.name;
          if (firstTag) {
            urls.push(
              `${siteConfig.url}/hashtag/${encodeURIComponent(firstTag)}`
            );
          }
          await submitManyToIndexNow(urls);
        } catch (error) {
          console.warn("[indexnow] post submit failed", error);
        }
      })();
    }

    // The worker checks whether this post (or gust) pushed the author over the
    // shitposter threshold inside the rolling window and grants the badge. The
    // wrapper swallows enqueue failures so a Redis hiccup never fails the post.
    await enqueueShitposterCheckSafely(sessionData.user.id);

    if (newPost) {
      const { publishFeedChange } =
        await import("@/lib/posts/publish-feed-change");
      void publishFeedChange(
        !communityId &&
          !newPost.isGust &&
          !newPost.moderated &&
          !newPost.explicitContent
          ? Date.now()
          : undefined,
        validatedInput.tags
      );
    }
    // The local transaction is final. A remote timeout must never ask the
    // composer to resubmit and create a second ASM post.
    const delivery: { blueskyDelivery?: BlueskyDelivery } = {};
    if (newPost && validatedInput.blueskyDid) {
      delivery.blueskyDelivery = "incomplete";
      if (
        !isResponse &&
        !validatedInput.isGust &&
        !communityId &&
        !communityShare &&
        !validatedInput.hnStory &&
        !validatedInput.worldStory &&
        !newPost.moderated &&
        !newPost.explicitContent &&
        newPost.content
      ) {
        try {
          const { crosspostToBluesky } =
            await import("@/lib/protocols/crosspost");
          delivery.blueskyDelivery = await crosspostToBluesky(
            sessionData.user.id,
            validatedInput.blueskyDid,
            newPost.id,
            newPost.content
          );
        } catch {
          console.warn("Bluesky cross-post delivery could not be confirmed");
        }
      }
    }
    return newPost ? { ...newPost, ...delivery } : newPost;
  } catch (error) {
    console.error("Error in submitPost:", error);
    throw error;
  }
}

export async function incrementPostView(postId: string) {
  const { getSessionFromApi } = await import("@/lib/auth/session");
  const session = await getSessionFromApi();
  const userId = session?.user?.id;
  if (!userId || typeof postId !== "string" || !postId) {
    return 0;
  }
  const result = await recordPostViews([postId], userId);
  return result.allowed ? (result.counts.get(postId)?.viewCount ?? 0) : 0;
}

export async function getPostViews(postId: string) {
  return await postViewsCache.getViews(postId);
}

export async function updatePostTags(postId: string, tags: string[]) {
  const { getSessionFromApi } = await import("@/lib/auth/session");
  const sessionData = await getSessionFromApi();
  if (!sessionData?.user) {
    throw new Error("Unauthorized");
  }

  const post = await prisma.orm.public.Posts.select("userId")
    .include("postToTags", (postTag) =>
      postTag.include("tag", (tag) => tag.select("name"))
    )
    .where({ id: postId })
    .first();

  if (!post) {
    throw new Error("Post not found");
  }
  if (post.userId !== sessionData.user.id) {
    throw new Error("Unauthorized");
  }

  const oldTags = post.postToTags.flatMap((postTag) =>
    postTag.tag ? [postTag.tag.name] : []
  );
  const tagsToAdd = tags.filter((t) => !oldTags.includes(t));
  const tagsToRemove = oldTags.filter((t) => !tags.includes(t));

  return await prisma.transaction(async (tx) => {
    if (tagsToRemove.length > 0) {
      await tx.orm.public.PostToTag.where((postTag) =>
        and(
          postTag.a.eq(postId),
          postTag.tag.some((tag) => tag.name.in(tagsToRemove))
        )
      ).deleteFirst();
    }
    await runSequentially(tagsToAdd, async (tagName) => {
      let tag = await tx.orm.public.Tag.select("id")
        .where({ name: tagName })
        .first();
      if (!tag) {
        tag = await tx.orm.public.Tag.create({
          id: randomUUID(),
          name: tagName,
        });
      }
      await tx.orm.public.PostToTag.create({ a: postId, b: tag.id });
    });
    const updatedPostRow = await getPostDataQuery(tx.orm, sessionData.user.id)
      .where({ id: postId })
      .first();
    if (!updatedPostRow) {
      throw new Error("Post not found");
    }
    await Promise.all([
      ...tagsToAdd.map((tagName) => tagCache.incrementTagCount(tagName)),
      ...tagsToRemove.map((tagName) => tagCache.decrementTagCount(tagName)),
    ]);
    return mapPostData(updatedPostRow);
  });
}

export async function updatePostMentions(postId: string, mentions: string[]) {
  try {
    const { getSessionFromApi } = await import("@/lib/auth/session");
    const sessionData = await getSessionFromApi();
    if (!sessionData?.user) {
      throw new Error("Unauthorized");
    }

    const post = await prisma.orm.public.Posts.select("userId")
      .include("mentions", (mention) => mention.select("id"))
      .where({ id: postId })
      .first();

    if (!post) {
      throw new Error("Post not found");
    }
    if (post.userId !== sessionData.user.id) {
      throw new Error("Unauthorized");
    }

    const notificationEvents = newNotificationEvents();
    const updated = await prisma.transaction(async (tx) => {
      await tx.orm.public.Mentions.where({ postId }).deleteFirst();

      if (mentions.length > 0) {
        const allowed = await tx.orm.public.Users.select("id")
          .where((user) =>
            and(
              user.id.in(mentions),
              user.id.neq(sessionData.user.id),
              visibleAccount(sessionData.user.id)(user)
            )
          )
          .all();
        if (allowed.length !== mentions.length) {
          throw new Error("One or more mentions are unavailable");
        }
        await runSequentially(mentions, async (userId) => {
          await tx.orm.public.Mentions.create({ postId, userId });
        });

        await runSequentially(mentions, async (userId) => {
          const notification = await tx.orm.public.Notifications.select(
            "id",
            "recipientId"
          ).create({
            _type: "MENTION",
            issuerId: sessionData.user.id,
            postId,
            recipientId: userId,
          });
          notificationEvents.created.push({
            notificationId: notification.id,
            recipientId: notification.recipientId,
          });
        });
      }

      const updatedRow = await getPostDataQuery(tx.orm, sessionData.user.id)
        .where({ id: postId })
        .first();
      if (!updatedRow) {
        throw new Error("Post not found");
      }
      return mapPostData(updatedRow);
    });
    flushNotificationEvents(notificationEvents, "mention");
    return updated;
  } catch (error) {
    console.error("Error updating mentions:", error);
    throw error;
  }
}
