import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";

import {
  accountDeletionReservationKey,
  prisma,
  reserveAccountDeletionIdentities,
  toPrismaDateTime,
} from "@asm/db";

import { prismaAdapter } from "./prisma-adapter";

test("Better Auth joins active sessions and refuses reserved identities and deleted users", async () => {
  if (process.env.ASM_TEST_CONTAINERS !== "1") {
    throw new Error("Disposable integration database required");
  }
  const secret = accountDeletionReservationKey();
  if (!secret) {
    throw new Error("Missing test secret");
  }
  const adapter = prismaAdapter(prisma)({});
  const userId = randomUUID();
  const token = randomUUID();
  const email = `${userId}@example.test`;
  const expiresAt = new Date(Date.now() + 600_000);
  const findSession = () =>
    adapter.findOne({
      model: "session",
      where: [{ field: "token", value: token }],
      join: { user: true },
    });
  try {
    await prisma.orm.public.Users.create({
      id: userId,
      displayName: "Adapter",
      username: userId,
    });
    await prisma.orm.public.Sessions.create({
      userId,
      token,
      expiresAt: toPrismaDateTime(expiresAt),
    });
    expect(await findSession()).toMatchObject({ user: { id: userId } });
    await prisma.transaction((tx) =>
      reserveAccountDeletionIdentities(
        tx,
        secret,
        [
          { kind: "email", value: email },
          { kind: "provider", provider: "google", issuer: "", value: userId },
        ],
        expiresAt
      )
    );
    await expect(
      adapter.update({
        model: "user",
        where: [{ field: "id", value: userId }],
        update: { email: email.toUpperCase() },
      })
    ).rejects.toThrow();
    await expect(
      adapter.create({
        model: "account",
        data: {
          providerId: "google",
          accountId: userId,
          userId,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      })
    ).rejects.toThrow();
    await prisma.orm.public.Users.where({ id: userId }).updateFirst({
      accountDeletionAcceptedAt: toPrismaDateTime(new Date()),
    });
    expect(
      await adapter.findOne({
        model: "user",
        where: [{ field: "id", value: userId }],
      })
    ).toBeNull();
    expect(await findSession()).not.toMatchObject({ user: { id: userId } });
    await expect(
      adapter.create({
        model: "session",
        data: {
          userId,
          token: randomUUID(),
          expiresAt,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      })
    ).rejects.toThrow();
  } finally {
    await prisma.orm.public.Users.where({ id: userId }).deleteAndCount();
  }
});
