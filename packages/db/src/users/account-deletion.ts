import { createHmac } from "node:crypto";

import { and } from "@prisma/orm-postgres/orm-client";

import { rawExecute, rawQuery } from "../messages/infrastructure/raw-sql";
import prisma from "../prisma";
import type { PrismaOrm, PrismaTransaction } from "../prisma";

const RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

export type AccountDeletionIdentity =
  | { kind: "email" | "username"; value: string }
  | { issuer: string; kind: "provider"; provider: string; value: string };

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
      ? [identity.kind, identity.provider, identity.issuer, identity.value]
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

// The lock covers unreserved identities too. All claim writers must hold it
// until their persistence transaction commits.
export async function lockAccountDeletionIdentities(
  transaction: PrismaTransaction,
  secret: string,
  identities: readonly AccountDeletionIdentity[]
): Promise<string[]> {
  const digests = [
    ...new Set(
      identities.map((identity) =>
        accountDeletionIdentityDigest(secret, identity)
      )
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
