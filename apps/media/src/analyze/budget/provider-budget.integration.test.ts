import { afterAll, expect, test } from "bun:test";

if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error("Run provider budget tests with bun run test --integration.");
}

// Provider-budget caps run as a Lua script inside the real Redis. The outage
// case exercises a real service interruption via CLIENT PAUSE, which outlasts
// the app client's command timeout, rather than a mocked rejection. Keys use
// far-future dates and the current date on a disposable Redis, so no
// namespacing mock is needed.
process.env.MEDIA_GEMINI_DAILY_REQUESTS = "4";
process.env.MEDIA_GEMINI_MONTHLY_REQUESTS = "6";
process.env.MEDIA_PROVIDER_BUDGET_ENABLED = "1";
process.env.MEDIA_VISION_DAILY_IMAGES = "100";
process.env.MEDIA_VISION_MONTHLY_IMAGES = "900";

const { redis } = await import("@asm/db");
const { reserveProviderRequest, ProviderBudgetDeferredError } =
  await import("./provider-budget");
const { withAnalysisLane } = await import("../state/analysis-context");

async function withRedisPaused<T>(run: () => Promise<T>): Promise<T> {
  // A real Redis pause outlasts the app client's 3s command timeout.
  await redis.client("PAUSE", 3500, "ALL");
  try {
    return await run();
  } finally {
    const probe = redis.duplicate({ commandTimeout: 5000 });
    try {
      await probe.ping();
    } finally {
      probe.disconnect();
    }
  }
}

afterAll(async () => {
  const keys = await redis.keys("media:budget:v1:*");
  if (keys.length > 0) {
    await redis.del(...keys);
  }
  redis.disconnect();
});

test("atomic caps reserve fresh capacity and separate daily from monthly limits", async () => {
  const now = new Date("2099-01-10T12:00:00Z");
  await withAnalysisLane(true, () => reserveProviderRequest("gemini", now));
  await expect(
    withAnalysisLane(true, () => reserveProviderRequest("gemini", now))
  ).rejects.toBeInstanceOf(ProviderBudgetDeferredError);
  const fresh = await Promise.allSettled(
    Array.from({ length: 10 }, () => reserveProviderRequest("gemini", now))
  );
  expect(fresh.filter((result) => result.status === "fulfilled")).toHaveLength(
    3
  );
  const tomorrow = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1)
  );
  await reserveProviderRequest("gemini", tomorrow);
  await reserveProviderRequest("gemini", tomorrow);
  await expect(
    reserveProviderRequest("gemini", tomorrow)
  ).rejects.toBeInstanceOf(ProviderBudgetDeferredError);
});

test("Vision backfills allow 50 daily and 550 monthly while respecting shared totals", async () => {
  const firstDay = new Date("2099-06-01T12:00:00Z");
  await Promise.all(
    Array.from({ length: 50 }, () =>
      withAnalysisLane(true, () => reserveProviderRequest("vision", firstDay))
    )
  );
  await expect(
    withAnalysisLane(true, () => reserveProviderRequest("vision", firstDay))
  ).rejects.toMatchObject({ limit: 50, reason: "daily-background", used: 50 });
  await Promise.all(
    Array.from({ length: 50 }, () => reserveProviderRequest("vision", firstDay))
  );
  await expect(
    reserveProviderRequest("vision", firstDay)
  ).rejects.toMatchObject({ limit: 100, reason: "daily-total", used: 100 });
  await Promise.all(
    Array.from({ length: 10 }, (_, index) => {
      const day = new Date(Date.UTC(2099, 5, index + 2, 12));
      return Promise.all(
        Array.from({ length: 50 }, () =>
          withAnalysisLane(true, () => reserveProviderRequest("vision", day))
        )
      );
    })
  );
  const nextDay = new Date("2099-06-12T12:00:00Z");
  await expect(
    withAnalysisLane(true, () => reserveProviderRequest("vision", nextDay))
  ).rejects.toMatchObject({
    limit: 550,
    reason: "monthly-background",
    used: 550,
  });
  await reserveProviderRequest("vision", nextDay);
});

test("reports the exact worker cap and UTC reset rather than implying a Google quota error", async () => {
  const now = new Date("2099-02-10T19:00:00Z");
  await withAnalysisLane(true, () => reserveProviderRequest("gemini", now));
  await expect(
    withAnalysisLane(true, () => reserveProviderRequest("gemini", now))
  ).rejects.toMatchObject({
    limit: 1,
    provider: "gemini",
    reason: "daily-background",
    retryAt: Date.parse("2099-02-11T00:00:01Z"),
    used: 1,
  });
  await Promise.all(
    Array.from({ length: 3 }, () => reserveProviderRequest("gemini", now))
  );
  await expect(reserveProviderRequest("gemini", now)).rejects.toMatchObject({
    limit: 4,
    reason: "daily-total",
    used: 4,
  });
  const tomorrow = new Date("2099-02-11T19:00:00Z");
  await expect(
    withAnalysisLane(true, () => reserveProviderRequest("gemini", tomorrow))
  ).rejects.toMatchObject({
    reason: "monthly-background",
    retryAt: Date.parse("2099-03-01T00:00:01Z"),
  });
  await reserveProviderRequest("gemini", tomorrow);
  await reserveProviderRequest("gemini", tomorrow);
  await expect(
    reserveProviderRequest("gemini", tomorrow)
  ).rejects.toMatchObject({ limit: 6, reason: "monthly-total", used: 6 });
});

test("a Redis timeout defers a request with quota available and recovers when Redis responds", async () => {
  const date = new Date("2099-03-12T12:00:00Z");
  await expect(
    withRedisPaused(() => reserveProviderRequest("gemini", date))
  ).rejects.toMatchObject({ reason: "storage-unavailable" });
  await reserveProviderRequest("gemini", date);
});
