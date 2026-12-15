import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";

import prisma, { toPrismaDateTime } from "../prisma";
import {
  accountDeletionDeadline,
  accountDeletionIdentityDigest,
  hasAccountDeletionReservation,
  isActiveAccount,
  reserveAccountDeletionIdentities,
} from "./account-deletion";
import { resolveUsername } from "./username-aliases";

test("a pending deletion denies account resolution and preserves the claim until its deadline", async () => {
  const host = new URL(process.env.DATABASE_URL ?? "http://invalid").hostname;
  if (!["localhost", "127.0.0.1"].includes(host)) {
    throw new Error("Local test database required");
  }
  const userId = randomUUID();
  const username = `deleted-${userId}`;
  const secret = randomUUID();
  const identity = { kind: "username", value: username } as const;
  const digest = accountDeletionIdentityDigest(secret, identity);
  const acceptedAt = new Date();
  const purgeAt = accountDeletionDeadline(acceptedAt);

  try {
    await prisma.orm.public.Users.create({
      displayName: "Deletion fixture",
      id: userId,
      username,
    });
    expect(await isActiveAccount(userId)).toBe(true);
    expect(await resolveUsername(username)).toMatchObject({ id: userId });

    await prisma.transaction(async (transaction) => {
      await reserveAccountDeletionIdentities(
        transaction,
        secret,
        [identity],
        purgeAt
      );
      await transaction.orm.public.Users.where({ id: userId }).update({
        accountDeletionAcceptedAt: toPrismaDateTime(acceptedAt),
      });
      await transaction.orm.public.AccountDeletionRequests.create({
        acceptedAt: toPrismaDateTime(acceptedAt),
        purgeAt: toPrismaDateTime(purgeAt),
        userId,
      });
    });

    expect(await isActiveAccount(userId)).toBe(false);
    expect(await resolveUsername(username)).toBeNull();
    expect(await hasAccountDeletionReservation([digest])).toBe(true);
    await expect(
      prisma.orm.public.Users.where({ id: userId }).delete()
    ).rejects.toThrow();

    await prisma.orm.public.AccountDeletionReservations.where({
      digest,
    }).update({
      expiresAt: toPrismaDateTime(new Date(0)),
    });
    expect(await hasAccountDeletionReservation([digest])).toBe(false);
  } finally {
    await prisma.orm.public.AccountDeletionRequests.where({
      userId,
    }).deleteAndCount();
    await prisma.orm.public.AccountDeletionReservations.where({
      digest,
    }).deleteAndCount();
    await prisma.orm.public.Users.where({ id: userId }).deleteAndCount();
  }
});
