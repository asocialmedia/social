import { createHmac } from "node:crypto";

import { and } from "@prisma/orm-postgres/orm-client";

import { rawExecute, rawQuery } from "../messages/infrastructure/raw-sql";
import prisma from "../prisma";
import type { PrismaOrm, PrismaTransaction } from "../prisma";

const RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

export type AccountDeletionIdentity =
  | { kind: "email" | "username"; value: string }
  | { issuer: string; kind: "provider"; provider: string; value: string };

export function accountDeletionReservationKey(): string | undefined {
  return (
    process.env.ACCOUNT_DELETION_RESERVATION_KEY ||
    process.env.BETTER_AUTH_SECRET
  );
}

export function accountDeletionDeadline(acceptedAt: Date): Date {
  return new Date(acceptedAt.getTime() + RETENTION_MS);
}

export function accountDeletionIdentityDigest(
  secret: string,
  identity: AccountDeletionIdentity
): string {
  if (!secret) {
    throw new Error("Account deletion reservation key is required");
  }
  const claim =
    identity.kind === "provider"
      ? [
          identity.kind,
          identity.provider,
          identity.provider === "bluesky" ? "" : identity.issuer,
          identity.value,
        ]
      : [identity.kind, identity.value.trim().toLowerCase()];
  return createHmac("sha256", secret)
    .update(JSON.stringify(["asm-account-deletion-v1", ...claim]))
    .digest("hex");
}

export async function isActiveAccount(
  userId: string,
  orm: PrismaOrm = prisma.orm
): Promise<boolean> {
  return Boolean(
    await orm.public.Users.select("id")
      .where((user) =>
        and(user.id.eq(userId), user.accountDeletionAcceptedAt.isNull())
      )
      .first()
  );
}

export async function lockActiveAccount(
  transaction: PrismaTransaction,
  userId: string
): Promise<boolean> {
  const { rows } = await rawQuery<{ id: string }>(
    `SELECT id FROM users
     WHERE id = $1 AND "accountDeletionAcceptedAt" IS NULL FOR KEY SHARE`,
    [userId],
    { id: "pg/text@1" },
    transaction
  );
  return rows.length > 0;
}

export async function accountDeletionClaimIsHeld(
  transaction: PrismaTransaction,
  identities: readonly AccountDeletionIdentity[]
): Promise<boolean> {
  const secret = accountDeletionReservationKey();
  if (!secret && process.env.NODE_ENV === "production") {
    throw new Error("Missing account reservation key");
  }
  return Boolean(
    secret &&
    (await hasAccountDeletionReservation(
      await lockAccountDeletionIdentities(transaction, secret, identities),
      transaction
    ))
  );
}

export async function redactAccountComments(
  transaction: PrismaTransaction,
  userId: string
): Promise<void> {
  await rawExecute(
    `UPDATE post_media SET status = 'DELETED', "failureCode" = 'ACCOUNT_DELETION'
     WHERE "commentId" IN (SELECT id FROM comments WHERE "userId" = $1)`,
    [userId],
    transaction
  );
  await rawExecute(
    `DELETE FROM notifications
     WHERE "commentId" IN (SELECT id FROM comments WHERE "userId" = $1)`,
    [userId],
    transaction
  );
  await transaction.orm.public.Comments.where({ userId }).updateAndCount({
    aura: 0,
    content: "",
    creationAura: 0,
    deleted: true,
    postReceivedAura: 0,
    receivedAura: 0,
    userId: null,
  });
  await rawExecute(
    `UPDATE external_comments
     SET content = '', deleted = true, "requestId" = id, "userId" = NULL
     WHERE "userId" = $1`,
    [userId],
    transaction
  );
}

// The lock covers unreserved identities too. All claim writers must hold it
// until their persistence transaction commits.
export async function lockAccountDeletionIdentities(
  transaction: PrismaTransaction,
  secret: string,
  identities: readonly AccountDeletionIdentity[]
): Promise<string[]> {
  const digests = [
    ...new Set(
      identities.flatMap((identity) => {
        const digest = accountDeletionIdentityDigest(secret, identity);
        // The account uniqueness constraint is provider plus subject, independent of issuer.
        return identity.kind === "provider" && identity.issuer
          ? [
              digest,
              accountDeletionIdentityDigest(secret, {
                ...identity,
                issuer: "",
              }),
            ]
          : [digest];
      })
    ),
  ].toSorted();
  for (const digest of digests) {
    // oxlint-disable-next-line no-await-in-loop -- Concurrent lock acquisition could deadlock overlapping claims.
    await rawQuery<{ acquired: boolean }>(
      "SELECT true AS acquired FROM pg_advisory_xact_lock(hashtextextended($1, 0))",
      [digest],
      { acquired: "pg/bool@1" },
      transaction
    );
  }
  return digests;
}

export async function hasAccountDeletionReservation(
  digests: readonly string[],
  transaction?: PrismaTransaction
): Promise<boolean> {
  if (digests.length === 0) {
    return false;
  }
  const { rows } = await rawQuery<{ reserved: boolean }>(
    `SELECT EXISTS (
      SELECT 1 FROM account_deletion_reservations
      WHERE digest = ANY($1::text[])
        AND "expiresAt" > clock_timestamp() AT TIME ZONE 'UTC'
    ) AS reserved`,
    [digests],
    { reserved: "pg/bool@1" },
    transaction
  );
  return rows[0]?.reserved === true;
}

export async function reserveAccountDeletionIdentities(
  transaction: PrismaTransaction,
  secret: string,
  identities: readonly AccountDeletionIdentity[],
  expiresAt: Date
): Promise<void> {
  const digests = await lockAccountDeletionIdentities(
    transaction,
    secret,
    identities
  );
  if (digests.length === 0) {
    return;
  }
  await rawExecute(
    `INSERT INTO account_deletion_reservations (digest, "expiresAt")
    SELECT digest, $2::timestamptz AT TIME ZONE 'UTC'
    FROM unnest($1::text[]) AS reservation(digest)
    ON CONFLICT (digest) DO UPDATE SET "expiresAt" =
      GREATEST(account_deletion_reservations."expiresAt", EXCLUDED."expiresAt")`,
    [digests, expiresAt],
    transaction
  );
}
