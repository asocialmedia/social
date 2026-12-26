import { expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";

import { prisma, toPrismaDateTime, sweepAccountDeletions } from "@asm/db";
import { chromium } from "playwright-core";

import { digest } from "../api/users/account-deletion/receipt";

const url = process.env.APP_URL;
const chrome = process.env.CHROME_PATH;
test.skipIf(process.env.ASM_DELETION_BROWSER !== "1")(
  "a signed-out browser checks a deletion receipt across cleanup without exposing it in URLs",
  async () => {
    if (
      !url ||
      !chrome ||
      process.env.ASM_TEST_CONTAINERS !== "1" ||
      !/^http:\/\/127\.0\.0\.1:\d+$/u.test(url) ||
      !["localhost", "127.0.0.1"].includes(
        new URL(process.env.DATABASE_URL ?? "http://invalid").hostname
      )
    ) {
      throw new Error("Use an isolated app and database");
    }
    const receipt = randomBytes(32).toString("hex");
    const userId = randomUUID();
    const receiptDigest = digest(receipt);
    const { Users, AccountDeletionRequests, AccountDeletionReservations } =
      prisma.orm.public;
    const browser = await chromium.launch({ executablePath: chrome });
    try {
      const acceptedAt = toPrismaDateTime(new Date());
      await Users.create({
        id: userId,
        username: userId,
        displayName: "Deleted account",
        accountDeletionAcceptedAt: acceptedAt,
      });
      await AccountDeletionRequests.create({
        userId,
        acceptedAt,
        receiptDigest,
        purgeAt: toPrismaDateTime(new Date(Date.now() + 86_400_000)),
        nextAttemptAt: toPrismaDateTime(new Date(Date.now() + 86_400_000)),
      });
      const page = await browser.newPage({
        viewport: { width: 375, height: 720 },
      });
      page.setDefaultTimeout(10_000);
      const urls: string[] = [];
      page.on("request", (request) => urls.push(request.url()));
      await page.goto(`${url}/deletion-status`);
      await page.evaluate(
        (code) => sessionStorage.setItem("asm:deletion-receipt", code),
        receipt
      );
      await page.reload();
      await page.getByText("Deletion scheduled", { exact: true }).waitFor();
      expect(
        await page.evaluate(() =>
          sessionStorage.getItem("asm:deletion-receipt")
        )
      ).toBeNull();
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth
        )
      ).toBe(true);
      const input = page.getByLabel("Receipt code");
      const check = page.getByRole("button", { name: "Check status" });
      await AccountDeletionRequests.where({ userId }).updateFirst({
        purgeAt: toPrismaDateTime(new Date(0)),
      });
      await check.click();
      await page.getByText("Final cleanup pending", { exact: true }).waitFor();
      await AccountDeletionRequests.where({ userId }).updateFirst({
        nextAttemptAt: toPrismaDateTime(new Date(0)),
      });
      await sweepAccountDeletions();
      await page.reload();
      await input.fill(receipt);
      await check.click();
      await page
        .getByText("Account deletion complete", { exact: true })
        .waitFor();
      await input.fill("0".repeat(64));
      await check.click();
      await page.getByText(/No matching request/u).waitFor();
      expect(
        await page
          .getByText("Account deletion complete", { exact: true })
          .count()
      ).toBe(0);
      expect(urls.some((entry) => entry.includes(receipt))).toBe(false);
    } finally {
      await browser.close();
      await AccountDeletionRequests.where({ userId }).deleteAndCount();
      await AccountDeletionReservations.where({
        digest: `complete:${receiptDigest}`,
      }).deleteAndCount();
      await Users.where({ id: userId }).deleteAndCount();
    }
  },
  60_000
);
