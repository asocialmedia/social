import { createLogger } from "@asm/logger";
import { and } from "@prisma/orm-postgres/orm-client";

import { communityVisibilityWhere } from "../communities/visibility";
import prisma, { fromPrismaDateTime, toPrismaDateTime } from "../prisma";
import type { PrismaTransaction } from "../prisma";
import { computeViewMilestoneAura } from "./engine";
import { invalidateAuraSignals } from "./signals";
import { clearPendingViewAbuseConfirmations } from "./view-abuse";
import { viewDelta } from "./view-policy";

const logger = createLogger({ serviceName: "view-aura" });
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const AUTOMATIC_DAILY_AURA = 200;

function lockPost(
  tx: PrismaTransaction,
  id: string,
  reader?: { id: string; showExplicitContent: boolean }
) {
  const visible = reader ? communityVisibilityWhere(reader.id) : null;
  return tx.orm.public.Posts.select(
    "aura",
    "eligibleViewCount",
    "id",
    "moderated",
    "rankedViewCount",
    "reviewedEligibleViewCount",
    "userId",
    "viewAuraHoldReason",
    "viewCount"
  )
    .where((post) =>
      and(
        post.id.eq(id),
        ...(visible ? [visible(post), post.moderated.eq(false)] : []),
        ...(reader && !reader.showExplicitContent
          ? [post.explicitContent.eq(false)]
          : [])
      )
    )
    .forNoKeyUpdate()
    .first();
}

type LockedPost = NonNullable<Awaited<ReturnType<typeof lockPost>>>;

async function settleAward(
  tx: PrismaTransaction,
  post: LockedPost,
  eligibleViews: number,
  now: Date,
  release = false
) {
  if (post.viewAuraHoldReason && !release) {
    return { amount: 0, held: true };
  }
  const pendingViews = eligibleViews - post.reviewedEligibleViewCount;
  const { aura } = computeViewMilestoneAura(
    post.reviewedEligibleViewCount,
    eligibleViews
  );
  const author =
    release || aura > 0
      ? await tx.orm.public.Users.select("aura", "banned")
          .where({ id: post.userId })
          .forNoKeyUpdate()
          .first()
      : null;
  if ((release || aura > 0) && (!author || author.banned)) {
    return { amount: 0, held: Boolean(post.viewAuraHoldReason) };
  }
  if (aura === 0) {
    if (release) {
      await tx.orm.public.Posts.where({ id: post.id }).updateFirst({
        viewAuraHoldReason: null,
      });
    }
    return { amount: 0, held: false };
  }
  if (!author) {
    throw new Error("Expected a locked author for a view award");
  }

  if (!release) {
    // The author lock serializes this budget across their posts.
    const recentAwards = await tx.orm.public.AuraLogs.where((log) =>
      and(
        log.userId.eq(post.userId),
        log._type.eq("POST_VIEWS_MILESTONE"),
        log.amount.gt(0),
        log.createdAt.gte(toPrismaDateTime(new Date(now.getTime() - DAY)))
      )
    ).aggregate((aggregate) => ({ aura: aggregate.sum("amount") }));
    const recentReaders = tx.orm.public.PostViewReaders.where((reader) =>
      and(
        reader.postId.eq(post.id),
        reader.firstViewedAt.gte(
          toPrismaDateTime(new Date(now.getTime() - HOUR))
        )
      )
    );
    const recent = await recentReaders.aggregate((aggregate) => ({
      count: aggregate.count(),
    }));
    const lessEstablished =
      recent.count >= 50
        ? await recentReaders
            .where((reader) =>
              reader.user.some((user) =>
                user.createdAt.gt(
                  toPrismaDateTime(new Date(now.getTime() - 14 * DAY))
                )
              )
            )
            .aggregate((aggregate) => ({ count: aggregate.count() }))
        : { count: 0 };
    const concentratedReaders =
      recent.count >= 50 && lessEstablished.count * 4 >= recent.count * 3;
    const reason =
      (recentAwards.aura ?? 0) + aura > AUTOMATIC_DAILY_AURA
        ? "AUTHOR_DAILY_AWARD_LIMIT"
        : concentratedReaders && "CONCENTRATED_NEW_READERS";
    if (reason) {
      await tx.orm.public.Posts.where({ id: post.id }).updateFirst({
        viewAuraHoldReason: reason,
      });
      return { amount: 0, held: true, reason };
    }
  }

  const award = await tx.orm.public.AuraLogs.create({
    _type: "POST_VIEWS_MILESTONE",
    amount: aura,
    eligibleViews: pendingViews,
    issuerId: post.userId,
    postId: post.id,
    targetUserId: post.userId,
    userId: post.userId,
  });
  await tx.orm.public.Users.where({ id: post.userId }).updateFirst({
    aura: author.aura + aura,
  });
  await tx.orm.public.Posts.where({ id: post.id }).updateFirst({
    aura: post.aura + aura,
    rankedViewCount: post.rankedViewCount + pendingViews,
    reviewedEligibleViewCount: eligibleViews,
    viewAuraHoldReason: null,
  });
  return { amount: aura, awardId: award.id, held: false };
}

export async function recordQualifiedPostView(
  postId: string,
  userId: string,
  now = new Date(),
  showExplicitContent = false
) {
  const result = await prisma.transaction(async (tx) => {
    const post = await lockPost(tx, postId, {
      id: userId,
      showExplicitContent,
    });
    if (!post || post.moderated) {
      return { outcome: "unavailable" as const, viewCount: 0 };
    }
    if (post.userId === userId) {
      return { outcome: "self" as const, viewCount: post.viewCount };
    }
    const viewer = await tx.orm.public.Users.select(
      "banned",
      "createdAt",
      "emailVerified"
    )
      .where({ id: userId })
      .first();
    if (!viewer || viewer.banned) {
      return { outcome: "unavailable" as const, viewCount: 0 };
    }
    const claims = tx.orm.public.PostViewReaders;
    const claim = await claims.where({ postId, userId }).first();
    const delta = viewDelta(
      Number(Boolean(claim)),
      claim
        ? now.getTime() - fromPrismaDateTime(claim.lastViewedAt).getTime()
        : 0,
      Number(viewer.emailVerified),
      now.getTime() - fromPrismaDateTime(viewer.createdAt).getTime(),
      Number(Boolean(claim?.eligibleAt))
    );
    const accepted = delta === 1 || delta === 3;
    const qualified = delta === 2 || delta === 3;
    if (!accepted && !qualified) {
      return { outcome: "duplicate" as const, viewCount: post.viewCount };
    }
    const timestamp = toPrismaDateTime(now);
    await (claim
      ? claims.where({ postId, userId }).updateFirst({
          ...(accepted ? { lastViewedAt: timestamp } : {}),
          ...(qualified ? { eligibleAt: timestamp } : {}),
        })
      : claims.create({
          eligibleAt: qualified ? timestamp : null,
          firstViewedAt: timestamp,
          lastViewedAt: timestamp,
          postId,
          userId,
        }));
    const viewCount = post.viewCount + Number(accepted);
    const eligibleViews = post.eligibleViewCount + Number(qualified);
    await tx.orm.public.Posts.where({ id: postId }).updateFirst({
      eligibleViewCount: eligibleViews,
      viewCount,
    });
    const award = qualified
      ? await settleAward(tx, post, eligibleViews, now)
      : null;
    return {
      authorId: post.userId,
      incremented: accepted,
      award,
      eligibleViews,
      outcome: qualified ? ("qualified" as const) : ("display-only" as const),
      viewCount,
    };
  });
  if (result.award?.amount && result.authorId) {
    await invalidateAuraSignals([result.authorId]);
    logger.info(
      {
        ...result.award,
        eligibleViews: result.eligibleViews,
        postId,
        userId: result.authorId,
      },
      "qualified view aura awarded"
    );
  } else if (result.award && "reason" in result.award) {
    logger.warn(
      {
        eligibleViews: result.eligibleViews,
        postId,
        reason: result.award.reason,
        userId: result.authorId,
      },
      "view aura award held"
    );
  }
  return result;
}

export async function reviewViewAura(
  postId: string,
  action: "hold" | "release" | "reject",
  moderatorId: string,
  reason: string
) {
  const result = await prisma.transaction(async (tx) => {
    const post = await lockPost(tx, postId);
    if (!post || (action !== "hold" && !post.viewAuraHoldReason)) {
      return null;
    }
    if (action === "release") {
      if (post.moderated) {
        return null;
      }
      const award = await settleAward(
        tx,
        post,
        post.eligibleViewCount,
        new Date(),
        true
      );
      if (award.held) {
        return null;
      }
      await clearPendingViewAbuseConfirmations(tx, postId);
      return { ...award, userId: post.userId };
    }
    await tx.orm.public.Posts.where({ id: postId }).updateFirst(
      action === "hold"
        ? { viewAuraHoldReason: reason }
        : {
            eligibleViewCount: post.reviewedEligibleViewCount,
            viewAuraHoldReason: null,
          }
    );
    await clearPendingViewAbuseConfirmations(tx, postId);
    return { amount: 0, held: action === "hold", userId: post.userId };
  });
  if (result) {
    logger.info(
      { ...result, action, moderatorId, postId, reason },
      "view aura moderation decision"
    );
    if (result.amount) {
      await invalidateAuraSignals([result.userId]);
    }
  }
  return result;
}

export async function reverseViewAura(
  awardId: string,
  moderatorId: string,
  reason: string
) {
  const result = await prisma.transaction(async (tx) => {
    const award = await tx.orm.public.AuraLogs.where({ id: awardId }).first();
    if (!award || award.amount <= 0 || award._type !== "POST_VIEWS_MILESTONE") {
      return null;
    }
    const post = award.postId ? await lockPost(tx, award.postId) : null;
    const author = await tx.orm.public.Users.select("aura")
      .where({ id: award.userId })
      .forNoKeyUpdate()
      .first();
    if (
      !author ||
      (await tx.orm.public.ViewAuraReversals.where({ awardId }).first()) ||
      (await tx.orm.public.AuraLogs.where({
        reversesAuraLogId: awardId,
        userId: award.userId,
      }).first())
    ) {
      return null;
    }
    const reversal = await tx.orm.public.AuraLogs.create({
      _type: "POST_VIEWS_MILESTONE",
      amount: -award.amount,
      issuerId: award.userId,
      moderationReason: reason,
      postId: post?.id ?? null,
      reversesAuraLogId: awardId,
      targetUserId: award.userId,
      userId: award.userId,
    });
    await tx.orm.public.ViewAuraReversals.create({
      awardId,
      moderatorId,
      reversalId: reversal.id,
    });
    await tx.orm.public.Users.where({ id: award.userId }).updateFirst({
      aura: author.aura - award.amount,
    });
    if (post) {
      await tx.orm.public.Posts.where({ id: post.id }).updateFirst({
        aura: post.aura - award.amount,
        rankedViewCount: Math.max(
          0,
          post.rankedViewCount - (award.eligibleViews ?? 0)
        ),
      });
    }
    return { reversalId: reversal.id, userId: award.userId };
  });
  if (result) {
    await invalidateAuraSignals([result.userId]);
    logger.info(
      { ...result, awardId, moderatorId },
      "view aura award reversed"
    );
  }
  return result;
}
