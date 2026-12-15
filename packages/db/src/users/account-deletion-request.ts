import { and } from "@prisma/orm-postgres/orm-client";

import { rawExecute, rawQuery } from "../messages/infrastructure/raw-sql";
import prisma, { fromPrismaDateTime, toPrismaDateTime } from "../prisma";
import type { PrismaOrm, PrismaTransaction } from "../prisma";
import {
  accountDeletionDeadline,
  accountDeletionReservationKey,
  reserveAccountDeletionIdentities,
} from "./account-deletion";
import type { AccountDeletionIdentity } from "./account-deletion";
import { redactAccountContent } from "./account-deletion-content";
import { accountCredentialFingerprint } from "./account-resolution";

const FRESH_SESSION_MS = 5 * 60 * 1000;

export async function accountDeletionOwnership(
  userId: string,
  orm: PrismaOrm = prisma.orm
) {
  const [communities, den] = await Promise.all([
    orm.public.Communities.select("id", "slug")
      .where({ ownerId: userId })
      .all(),
    orm.public.MessageConversations.select("id")
      .where({ _type: "DEN", ownerId: userId })
      .first(),
  ]);
  return {
    communities,
    ownsCommunity: communities.length > 0,
    ownsDen: Boolean(den),
  };
}

export type AccountDeletionResult =
  | { status: "accepted"; acceptedAt: Date; purgeAt: Date }
  | {
      status:
        | "admin-required"
        | "unavailable"
        | "reauthenticate"
        | "confirmation-mismatch"
        | "ownership-transfer-required";
    };

async function pendingIdentities(
  transaction: PrismaTransaction,
  user: {
    id: string;
    username: string;
    email: string | null;
    discordId: string | null;
    githubId: string | null;
    googleId: string | null;
    redditId: string | null;
    twitterId: string | null;
  },
  now: Date
): Promise<AccountDeletionIdentity[]> {
  const [accounts, aliases] = await Promise.all([
    transaction.orm.public.Accounts.select("accountId", "issuer", "providerId")
      .where((account) =>
        and(account.userId.eq(user.id), account.providerId.neq("credential"))
      )
      .all(),
    transaction.orm.public.UsernameAliases.select("username")
      .where((alias) =>
        and(alias.userId.eq(user.id), alias.expiresAt.gt(toPrismaDateTime(now)))
      )
      .all(),
  ]);
  const identities: AccountDeletionIdentity[] = [
    { kind: "username", value: user.username },
    ...aliases.map(({ username }): AccountDeletionIdentity => ({
      kind: "username",
      value: username,
    })),
    ...accounts.map((account): AccountDeletionIdentity => ({
      issuer: account.issuer,
      kind: "provider",
      provider: account.providerId,
      value: account.accountId,
    })),
  ];
  if (user.email && !user.email.endsWith("@reddit.local")) {
    identities.push({ kind: "email", value: user.email });
  }
  for (const [provider, value] of [
    ["discord", user.discordId],
    ["github", user.githubId],
    ["google", user.googleId],
    ["reddit", user.redditId],
    ["twitter", user.twitterId],
  ] as const) {
    if (value) {
      identities.push({ issuer: "", kind: "provider", provider, value });
    }
  }
  return identities;
}

async function transferCommunities(
  tx: PrismaTransaction,
  userId: string,
  count: number,
  successors: Record<string, string>
) {
  if (count !== Object.keys(successors).length) {
    return false;
  }
  if (!count) {
    return true;
  }
  const parameters = [userId, JSON.stringify(successors)];
  const { rows } = await rawQuery<{ id: string }>(
    `SELECT c.id FROM communities c JOIN community_members m ON m."communityId"=c.id
 JOIN users u ON u.id=m."userId"
 WHERE c."ownerId"=$1 AND m.role='MODERATOR' AND m.status='ACTIVE'
 AND u.username=($2::jsonb ->> c.id) AND NOT u.banned AND u."accountDeletionAcceptedAt" IS NULL AND u.id<>$1
 ORDER BY c.id FOR UPDATE OF c,m,u`,
    parameters,
    { id: "pg/text@1" },
    tx
  );
  if (rows.length !== count) {
    return false;
  }
  const updated = await rawExecute(
    `WITH transferred AS (
 UPDATE communities c SET "ownerId"=u.id FROM users u WHERE c."ownerId"=$1 AND u.username=($2::jsonb ->> c.id)
 RETURNING c.id,c."ownerId")
 UPDATE community_members m SET role='OWNER' FROM transferred t WHERE m."communityId"=t.id AND m."userId"=t."ownerId"`,
    parameters,
    tx
  );
  if (updated.affectedRows !== count) {
    throw new Error("Ownership changed during deletion");
  }
  return true;
}

export async function requestAccountDeletion(input: {
  successors?: Record<string, string>;
  receiptDigest?: string;
  fingerprint?: string;
  sessionId: string;
  userId: string;
  username: string;
}): Promise<AccountDeletionResult> {
  const secret = accountDeletionReservationKey();
  if (!secret) {
    return { status: "unavailable" };
  }

  return await prisma.transaction(async (transaction) => {
    const { rows: locked } = await rawQuery<{ id: string }>(
      "SELECT id FROM users WHERE id = $1 FOR UPDATE",
      [input.userId],
      { id: "pg/text@1" },
      transaction
    );
    if (!locked.length) {
      return { status: "unavailable" };
    }
    const alreadyAccepted =
      await transaction.orm.public.AccountDeletionRequests.where({
        userId: input.userId,
      }).first();
    if (alreadyAccepted) {
      return {
        acceptedAt: fromPrismaDateTime(alreadyAccepted.acceptedAt),
        purgeAt: fromPrismaDateTime(alreadyAccepted.purgeAt),
        status: "accepted",
      };
    }

    const { rows: time } = await rawQuery<{ now: Date }>(
      "SELECT clock_timestamp() AT TIME ZONE 'UTC' AS now",
      [],
      { now: "pg/timestamp-temporal@1" },
      transaction
    );
    const [clock] = time;
    if (!clock) {
      throw new Error("Could not read the database clock");
    }
    if (
      input.fingerprint &&
      input.fingerprint !==
        (await accountCredentialFingerprint(input.userId, transaction))
    ) {
      return { status: "reauthenticate" };
    }
    const acceptedAt = clock.now;
    const purgeAt = accountDeletionDeadline(acceptedAt);
    const session = await transaction.orm.public.Sessions.select("createdAt")
      .where((row) =>
        and(
          row.id.eq(input.sessionId),
          row.impersonatedBy.isNull(),
          row.userId.eq(input.userId),
          row.expiresAt.gt(toPrismaDateTime(acceptedAt))
        )
      )
      .first();
    if (
      !session ||
      fromPrismaDateTime(session.createdAt).getTime() <
        acceptedAt.getTime() - FRESH_SESSION_MS
    ) {
      return { status: "reauthenticate" };
    }
    const user = await transaction.orm.public.Users.select(
      "accountDeletionAcceptedAt",
      "discordId",
      "email",
      "githubId",
      "googleId",
      "id",
      "role",
      "redditId",
      "twitterId",
      "username"
    )
      .where({ id: input.userId })
      .first();
    if (!user || user.accountDeletionAcceptedAt) {
      return { status: "unavailable" };
    }
    if (user.role === "admin") {
      return { status: "admin-required" };
    }
    if (user.username !== input.username.trim()) {
      return { status: "confirmation-mismatch" };
    }
    const ownership = await accountDeletionOwnership(user.id, transaction.orm);
    if (
      ownership.ownsDen ||
      !(await transferCommunities(
        transaction,
        user.id,
        ownership.communities.length,
        input.successors ?? {}
      ))
    ) {
      return { status: "ownership-transfer-required" };
    }

    await reserveAccountDeletionIdentities(
      transaction,
      secret,
      await pendingIdentities(transaction, user, acceptedAt),
      purgeAt
    );
    await transaction.orm.public.AccountDeletionRequests.create({
      acceptedAt: toPrismaDateTime(acceptedAt),
      nextAttemptAt: toPrismaDateTime(acceptedAt),
      receiptDigest: input.receiptDigest ?? null,
      purgeAt: toPrismaDateTime(purgeAt),
      userId: user.id,
    });
    await redactAccountContent(transaction, user.id, purgeAt);
    await transaction.orm.public.Users.where({ id: user.id }).update({
      accountDeletionAcceptedAt: toPrismaDateTime(acceptedAt),
      avatarUrl: null,
      avatarKey: null,
      avatarMediaId: null,
      bannerKey: null,
      bannerMediaId: null,
      aura: 0,
      email: null,
      googleId: null,
      redditId: null,
      githubId: null,
      discordId: null,
      twitterId: null,
      banned: true,
      role: "user",
      banReason: null,
      banExpires: null,
      lastLoginMethod: null,
      badge: null,
      badges: null,
      bannerUrl: null,
      bio: null,
      customDomain: null,
      customUrls: null,
      displayName: "Deleted account",
      displayUsername: null,
      emailVerified: false,
      emailVerifiedAt: null,
      githubUsername: null,
      image: null,
      linkedinUsername: null,
      name: null,
      networkPreferences: null,
      passwordHash: null,
      redditUsername: null,
      twitterUsername: null,
      twoFactorEnabled: false,
      username: `~deleted-${crypto.randomUUID()}`,
    });
    await transaction.orm.public.Accounts.where({
      userId: user.id,
    }).deleteAndCount();
    if (user.email) {
      await rawExecute(
        `DELETE FROM verification WHERE identifier = $1 OR right(identifier, length($1)+1) = '-' || $1`,
        [user.email],
        transaction
      );
    }
    await transaction.orm.public.Sessions.where({
      userId: user.id,
    }).deleteAndCount();
    await transaction.orm.public.Passkey.where({
      userId: user.id,
    }).deleteAndCount();
    await transaction.orm.public.TwoFactor.where({
      userId: user.id,
    }).deleteAndCount();
    await transaction.orm.public.Verification.where({
      userId: user.id,
    }).deleteAndCount();
    await transaction.orm.public.PasswordResetTokens.where({
      userId: user.id,
    }).deleteAndCount();
    await transaction.orm.public.PushSubscriptions.where({
      userId: user.id,
    }).deleteAndCount();
    await transaction.orm.public.DevicePushTokens.where({
      userId: user.id,
    }).deleteAndCount();
    await transaction.orm.public.UsernameAliases.where({
      userId: user.id,
    }).deleteAndCount();

    return { acceptedAt, purgeAt, status: "accepted" };
  });
}
