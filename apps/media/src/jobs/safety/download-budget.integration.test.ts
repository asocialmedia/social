import { expect, test } from "bun:test";

import { redis } from "@asm/db";

import {
  ExternalMediaDownloadDeferredError,
  reserveDownloads,
} from "./download-budget";

if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error("Run download tests with bun run test --integration.");
}

test("a denied gallery stays pending without overcharging the window", async () => {
  const key = `test:downloads:${crypto.randomUUID()}`;
  try {
    await reserveDownloads(key, 2, 3);
    await expect(reserveDownloads(key, 2, 3)).rejects.toBeInstanceOf(
      ExternalMediaDownloadDeferredError
    );
    expect(await redis.get(key)).toBe("2");
    const attempts = await Promise.allSettled([
      reserveDownloads(key, 1, 3),
      reserveDownloads(key, 1, 3),
    ]);
    expect(attempts.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await redis.get(key)).toBe("3");
    expect(await redis.pttl(key)).toBeGreaterThan(0);
  } finally {
    await redis.del(key);
  }
});
