import { and, or, prisma, rawQuery, reverseExactAura } from "@asm/db";
import type { PrismaTransaction } from "@asm/db";

import relationshipLockSql from "./lockRelationship.sql" with { type: "text" };

// Serialize both directions before checking the pair, including when no edge exists yet.
export async function lockRelationship(
  tx: PrismaTransaction,
  a: string,
  b: string
) {
  await rawQuery<{ ok: string }>(
    relationshipLockSql,
    [JSON.stringify(["relationship", ...[a, b].toSorted()])],
    { ok: "pg/text@1" },
    tx
  );
}

export async function areBlocked(a: string, b: string, tx?: PrismaTransaction) {
  return Boolean(
    await (tx ?? prisma).orm.public.Blocks.select("blockerId")
      .where((row) =>
        or(
          and(row.blockerId.eq(a), row.blockedId.eq(b)),
          and(row.blockerId.eq(b), row.blockedId.eq(a))
        )
      )
      .first()
  );
}

export async function removeFollow(
  tx: PrismaTransaction,
  followerId: string,
  userId: string
) {
  // Read the stored open positions before deleting: unfollowing reverses
  // exactly what this follow awarded. Legacy follows carry zeros and
  // reverse nothing - conservative under-refund by design.
  const existingFollow = await tx.orm.public.Follows.where((follow) =>
    and(follow.followerId.eq(followerId), follow.followingId.eq(userId))
  ).first();

  if (existingFollow) {
    await tx.orm.public.Follows.where((follow) =>
      and(follow.followerId.eq(followerId), follow.followingId.eq(userId))
    ).deleteFirst();

    await tx.orm.public.Notifications.where((notification) =>
      and(
        notification.issuerId.eq(followerId),
        notification.recipientId.eq(userId),
        notification._type.eq("FOLLOW")
      )
    ).deleteFirst();

    if (existingFollow.gainedAura !== 0) {
      await reverseExactAura(tx, {
        issuerId: followerId,
        openAmount: existingFollow.gainedAura,
        recipientId: userId,
        targetUserId: userId,
        type: "FOLLOW_GAINED",
      });
    }

    if (existingFollow.givenAura !== 0) {
      await reverseExactAura(tx, {
        issuerId: followerId,
        openAmount: existingFollow.givenAura,
        recipientId: followerId,
        targetUserId: followerId,
        type: "FOLLOW_GIVEN",
      });
    }
  }

  return Boolean(existingFollow);
}
