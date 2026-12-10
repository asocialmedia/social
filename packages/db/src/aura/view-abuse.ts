import { createLogger } from "@asm/logger";
import { and } from "@prisma/orm-postgres/orm-client";

import { userCache } from "../../cache/user-cache";
import prisma, { toPrismaDateTime } from "../prisma";

const logger = createLogger({ serviceName: "view-abuse" });
const DAY = 24 * 60 * 60 * 1000;

export function isViewAbuseReviewer(userId: string): boolean {
  return (process.env.VIEW_ABUSE_REVIEWER_IDS ?? "")
    .split(",")
    .some((id) => id.trim() === userId);
}

export async function confirmViewAbuse(input: {
  evidence: string;
  moderatorId: string;
  postId: string;
  userId: string;
}) {
  const { moderatorId, postId, userId, evidence } = input;
  const result = await prisma.transaction(async (tx) => {
    const moderator = await tx.orm.public.Users.select("id", "banned", "role")
      .where({ id: moderatorId })
      .first();
    const isAdmin = moderator?.role === "admin";
    if (
      !moderator ||
      (!isAdmin && !isViewAbuseReviewer(moderatorId)) ||
      moderator.banned ||
      moderatorId === userId
    ) {
      return null;
    }
    const post = await tx.orm.public.Posts.select(
      "userId",
      "viewAuraHoldReason"
    )
      .where({ id: postId })
      .forNoKeyUpdate()
      .first();
    const user = await tx.orm.public.Users.select("id", "banned", "role")
      .where({ id: userId })
      .forNoKeyUpdate()
      .first();
    if (
      !user ||
      user.role !== "user" ||
      isViewAbuseReviewer(userId) ||
      !post?.viewAuraHoldReason
    ) {
      return null;
    }
    const reader = await tx.orm.public.PostViewReaders.select("postId")
      .where({ postId, userId })
      .first();
    if (post.userId !== userId && !reader) {
      return null;
    }
    const confirmations = tx.orm.public.ViewAbuseConfirmations;
    if (
      await confirmations
        .select("userId")
        .where({ moderatorId, postId, userId })
        .first()
    ) {
      return { banned: false, recorded: false };
    }
    const now = Date.now();
    if (isAdmin) {
      await confirmations.create({ evidence, moderatorId, postId, userId });
      return { banned: false, recorded: true };
    }
    const admin = await tx.orm.public.Users.select("id")
      .where({ banned: false, role: "admin" })
      .first();
    const decisions = await confirmations
      .select("moderatorId")
      .where((row) => and(row.userId.eq(userId), row.postId.eq(postId)))
      .all();
    if (
      !admin ||
      decisions.length !== 1 ||
      decisions[0]?.moderatorId !== admin.id
    ) {
      return { banned: false, recorded: false };
    }
    const adminDecision = await confirmations
      .select("userId")
      .where((row) =>
        and(
          row.userId.eq(userId),
          row.postId.eq(postId),
          row.moderatorId.eq(admin.id),
          row.createdAt.gte(toPrismaDateTime(new Date(now - 7 * DAY)))
        )
      )
      .first();
    if (!adminDecision) {
      return { banned: false, recorded: false };
    }
    await confirmations.create({ evidence, moderatorId, postId, userId });
    if (user.banned) {
      return { banned: false, recorded: true };
    }
    await tx.orm.public.Users.where({ id: userId }).update({
      banExpires: toPrismaDateTime(new Date(now + 7 * DAY)),
      banReason:
        "View manipulation confirmed by an admin and an independent reviewer",
      banned: true,
    });
    await tx.orm.public.Sessions.where({ userId }).deleteAndCount();
    return { banned: true, recorded: true };
  });
  if (result?.recorded) {
    logger.warn(
      { ...result, moderatorId, postId, userId },
      "view abuse confirmation recorded"
    );
  }
  if (result?.banned) {
    await Promise.all([
      userCache.invalidateUserDetail(userId),
      userCache.invalidateUserList(),
    ]);
  }
  return result;
}
