import { createLogger } from "@asm/logger";

import { userCache } from "../../cache/user-cache";
import prisma, { fromPrismaDateTime, toPrismaDateTime } from "../prisma";
import type { PrismaTransaction } from "../prisma";

const logger = createLogger({ serviceName: "view-abuse" });
const DAY = 24 * 60 * 60 * 1000;
const CONFIRMATION_WINDOW_MS = 7 * DAY;

// The caller holds the post lock shared by review decisions and confirmations.
export async function clearPendingViewAbuseConfirmations(
  tx: PrismaTransaction,
  postId: string
) {
  const confirmations = tx.orm.public.ViewAbuseConfirmations.where({ postId });
  const pending = await confirmations
    .groupBy("userId")
    .aggregate((group) => ({ decisions: group.count() }));
  const users = pending
    .filter((entry) => entry.decisions === 1)
    .map((entry) => entry.userId);
  if (users.length) {
    await confirmations.where((row) => row.userId.in(users)).deleteAndCount();
  }
}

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
    const now = Date.now();
    const decisions = await confirmations
      .select("createdAt", "moderatorId")
      .where({ postId, userId })
      .all();
    const [previous] = decisions;
    if (isAdmin) {
      if (
        decisions.length > 1 ||
        (previous &&
          now - fromPrismaDateTime(previous.createdAt).getTime() <=
            CONFIRMATION_WINDOW_MS)
      ) {
        return { banned: false, recorded: false };
      }
      if (previous) {
        // A replacement admin starts a fresh confirmation after expiry.
        await confirmations.where({ postId, userId }).deleteAndCount();
      }
      await confirmations.create({
        createdAt: toPrismaDateTime(new Date(now)),
        evidence,
        moderatorId,
        postId,
        userId,
      });
      return { banned: false, recorded: true };
    }
    const admin = await tx.orm.public.Users.select("id")
      .where({ banned: false, role: "admin" })
      .first();
    if (
      !admin ||
      decisions.length !== 1 ||
      previous?.moderatorId !== admin.id ||
      now - fromPrismaDateTime(previous.createdAt).getTime() >
        CONFIRMATION_WINDOW_MS
    ) {
      return { banned: false, recorded: false };
    }
    await confirmations.create({ evidence, moderatorId, postId, userId });
    if (user.banned) {
      return { banned: false, recorded: true };
    }
    await tx.orm.public.Users.where({ id: userId }).updateFirst({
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
