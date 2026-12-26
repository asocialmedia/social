"use server";

import {
  campaignFeedback,
  and,
  invalidateFypProfile,
  prisma,
  resolveLastRankingContext,
} from "@asm/db";
import { createLogger } from "@asm/logger";

import { getSessionFromApi } from "@/lib/auth/session";
import { recordNegativeRecommendationInteraction } from "@/lib/recommendations/record-event";

const logger = createLogger({ serviceName: "recommendation-actions" });

// Dismissing a post from a ranked feed. This is a durable hide, not just a
// client-side removal: the event is written to the same RecommendationEvent
// table the profile reads, and `getPersonalizedFeedPage` excludes any post with
// a NOT_INTERESTED event from the candidate pool, so the dismissal survives a
// reload. Undo deletes the event and the post becomes eligible again.
//
// Post existence is verified so a crafted id cannot seed rows for a post that
// does not exist (the FK would reject it anyway, but a clean error is nicer).
async function requirePost(postId: string): Promise<void> {
  const post = await prisma.orm.public.Posts.select("id")
    .where({ id: postId })
    .first();
  if (!post) {
    throw new Error("Post not found");
  }
}

export async function hideRecommendationPost(postId: string): Promise<void> {
  const session = await getSessionFromApi();
  const userId = session?.user?.id;
  if (!userId) {
    throw new Error("Sign in to do that");
  }

  await requirePost(postId);

  // One NOT_INTERESTED row per (user, post). A select-then-create pair is NOT
  // safe here: two tabs can both read "no row" before either creates, leaving
  // two rows (or a duplicate-key ERROR in the DB log). `dedupeKey` is the
  // table's existing unique column, so an upsert on it is atomic - the second
  // writer hits ON CONFLICT and becomes a no-op instead of an error.
  const rankingContext = await resolveLastRankingContext(userId, postId);
  const dedupeKey = `not_interested:${userId}:${postId}`;
  await prisma.orm.public.RecommendationEvents.upsert({
    conflictOn: ["dedupeKey"],
    create: {
      ...(rankingContext
        ? {
            rankingContext: {
              ...rankingContext,
              attribution: "last_impression",
            },
          }
        : {}),
      dedupeKey,
      eventType: "NOT_INTERESTED",
      postId,
      userId,
    },
    update: {},
  });

  // The taste profile was built with this post's author/tags down-weighted;
  // dropping the cache lets the next feed build reflect the hide.
  await invalidateFypProfile(userId);
  await recordNegativeRecommendationInteraction(
    userId,
    postId,
    "notInterested"
  );
  await campaignFeedback(userId, postId, false).catch(() => null);
  logger.info({ postId, userId }, "recommendation post hidden");
}

export async function unhideRecommendationPost(postId: string): Promise<void> {
  const session = await getSessionFromApi();
  const userId = session?.user?.id;
  if (!userId) {
    throw new Error("Sign in to do that");
  }

  await prisma.orm.public.RecommendationEvents.where((event) =>
    and(
      event.eventType.eq("NOT_INTERESTED"),
      event.postId.eq(postId),
      event.userId.eq(userId)
    )
  ).deleteFirst();

  await invalidateFypProfile(userId);
  await recordNegativeRecommendationInteraction(
    userId,
    postId,
    "notInterested",
    true
  );
  await campaignFeedback(userId, postId, true).catch(() => null);
  logger.info({ postId, userId }, "recommendation post unhidden");
}
