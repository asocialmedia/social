import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";

import { relayCredential } from "@asm/config/relay-credential";

import prisma, { toPrismaDateTime } from "../prisma";
import { accountDeletionProgress } from "./account-deletion";
import { processAccountDeletion } from "./account-deletion-purge";

test.skipIf(process.env.ASM_RELAY_TEST !== "1")(
  "relay erasure waits for the deletion deadline and retries before finalizing the account",
  async () => {
    const host = new URL(process.env.DATABASE_URL ?? "http://invalid").hostname;
    const worker = process.env.ASM_RELAY_ERASURE_TOKEN_FILE;
    const gateway = process.env.ASM_RELAY_TOKEN_FILE;
    const port = process.env.ASM_RELAY_PORT;
    if (
      process.env.ASM_TEST_CONTAINERS !== "1" ||
      !["localhost", "127.0.0.1"].includes(host) ||
      !worker ||
      !gateway ||
      !port ||
      !/^\d+$/u.test(port)
    ) {
      throw new Error("Use the isolated secure delivery fixture");
    }
    const userId = randomUUID();
    const receiptDigest = randomUUID().replaceAll("-", "").repeat(2);
    const key = randomUUID();
    const fingerprint = randomUUID().replaceAll("-", "").repeat(2);
    const token = await relayCredential(undefined, gateway);
    async function enroll() {
      const response = await fetch(`http://127.0.0.1:${port}/v1`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}` },
        body: JSON.stringify({
          actor: userId,
          room: "retention",
          proof: { device: "phone", key, nonce: randomUUID() },
          command: { op: "enroll", fingerprint },
        }),
        redirect: "error",
      });
      await response.body?.cancel();
      return response.status;
    }
    const { Users, AccountDeletionRequests } = prisma.orm.public;
    try {
      await Users.create({
        id: userId,
        displayName: "Relay cleanup fixture",
        username: userId,
      });
      expect(await enroll()).toBe(200);
      await processAccountDeletion(userId);
      expect(await enroll()).toBe(200);
      const acceptedAt = toPrismaDateTime(new Date());
      await Users.where({ id: userId }).updateFirst({
        accountDeletionAcceptedAt: acceptedAt,
      });
      expect(await accountDeletionProgress(receiptDigest)).toBeNull();
      await AccountDeletionRequests.create({
        receiptDigest,
        userId,
        acceptedAt,
        purgeAt: toPrismaDateTime(new Date(Date.now() + 86_400_000)),
      });
      await prisma.orm.public.AccountDeletionObjects.create({
        userId,
        key: randomUUID(),
      });
      await expect(
        processAccountDeletion(userId, () =>
          Promise.reject(new Error("Offline"))
        )
      ).rejects.toThrow("Account object cleanup failed");
      expect(await accountDeletionProgress(receiptDigest)).toMatchObject({
        status: "scheduled",
        pending: true,
      });
      await processAccountDeletion(userId, () => Promise.resolve());
      expect(await enroll()).toBe(200);
      expect(await accountDeletionProgress(receiptDigest)).toMatchObject({
        status: "scheduled",
        pending: false,
      });
      await AccountDeletionRequests.where({ userId }).updateFirst({
        purgeAt: toPrismaDateTime(new Date(0)),
      });
      process.env.ASM_RELAY_ERASURE_TOKEN_FILE = gateway;
      await expect(processAccountDeletion(userId)).rejects.toThrow(
        "Relay account cleanup failed"
      );
      expect(
        await AccountDeletionRequests.where({ userId }).first()
      ).toBeTruthy();
      expect(await Users.where({ id: userId }).first()).toBeTruthy();
      expect(await enroll()).toBe(200);
      expect(await accountDeletionProgress(receiptDigest)).toMatchObject({
        status: "finalizing",
      });
      process.env.ASM_RELAY_ERASURE_TOKEN_FILE = worker;
      await processAccountDeletion(userId);
      expect(await enroll()).toBe(403);
      expect(
        await AccountDeletionRequests.where({ userId }).first()
      ).toBeNull();
      expect(await Users.where({ id: userId }).first()).toBeNull();
      await processAccountDeletion(userId);
      expect(await enroll()).toBe(403);
      expect(await accountDeletionProgress(receiptDigest)).toEqual({
        status: "completed",
      });
      await prisma.orm.public.AccountDeletionReservations.where({
        digest: `complete:${receiptDigest}`,
      }).updateFirst({ expiresAt: toPrismaDateTime(new Date(0)) });
      expect(await accountDeletionProgress(receiptDigest)).toBeNull();
    } finally {
      await prisma.orm.public.AccountDeletionReservations.where({
        digest: `complete:${receiptDigest}`,
      }).deleteAndCount();
      process.env.ASM_RELAY_ERASURE_TOKEN_FILE = worker;
      await prisma.orm.public.AccountDeletionObjects.where({
        userId,
      }).deleteAndCount();
      await AccountDeletionRequests.where({ userId }).deleteAndCount();
      await Users.where({ id: userId }).deleteAndCount();
    }
  }
);
