import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  mock,
  test,
} from "bun:test";

import { redis } from "@asm/db";

if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error("Run Clef budget tests with bun run test --integration.");
}

const fetchRequests: { body: Record<string, unknown>; url: string }[] = [];
const originalFetch = globalThis.fetch;
const environment = {
  CLEF_DAILY_NEURONS: 9000,
  CLEF_ENABLED: true,
  CLOUDFLARE_ACCOUNT_ID: "a".repeat(32),
  CLOUDFLARE_API_TOKEN: "test-token",
  EXTERNAL_CLEF_ENABLED: true,
};
mock.module("../../runtime/env", () => ({
  workerEnv: environment,
}));
const { clefSafetyVerdict, evaluateClef, ClefDeferredError, withAnalysisLane } =
  await import("./clef");

const prefix = () => `media:clef:${environment.CLOUDFLARE_ACCOUNT_ID}`;
const budgetKey = () =>
  `${prefix()}:neurons:${new Date().toISOString().slice(0, 10)}`;
const consumed = async () => Number(await redis.get(budgetKey()));
afterAll(() => redis.disconnect());

function fakeResult(body: Record<string, unknown>) {
  const questions = body.questions as Record<string, unknown>;
  return {
    answers: Object.fromEntries(
      Object.keys(questions).map((key) => [
        key,
        { noul: key === "topic_anime" ? 0.95 : 0.01, type: "noul" },
      ])
    ),
    model: "clef-flash",
    usage: { input_tokens: 1200, output_tokens: 0 },
  };
}

beforeEach(() => {
  environment.CLEF_ENABLED = true;
  environment.EXTERNAL_CLEF_ENABLED = true;
  environment.CLOUDFLARE_ACCOUNT_ID = crypto.randomUUID().replaceAll("-", "");
  fetchRequests.length = 0;
  globalThis.fetch = (async (
    url: string | URL | Request,
    options?: RequestInit
  ) => {
    const body = JSON.parse(String(options?.body)) as Record<string, unknown>;
    fetchRequests.push({ body, url: String(url) });
    return await Promise.resolve(
      Response.json({ result: fakeResult(body), success: true })
    );
  }) as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe("Clef decisions and budget", () => {
  test("ASM topic classification stays enabled while external requests cannot spend its allowance", async () => {
    environment.EXTERNAL_CLEF_ENABLED = false;
    await expect(
      evaluateClef({
        imagePath: "missing-image.jpg",
        source: "external",
        text: "network post",
      })
    ).rejects.toThrow("disabled");
    expect(fetchRequests).toHaveLength(0);
    expect(await consumed()).toBe(0);
    const decision = await evaluateClef({ text: "ASM post or gust caption" });
    expect(decision.tags).toContain("anime");
    expect(fetchRequests).toHaveLength(1);
    expect(await consumed()).toBeGreaterThan(0);
  });
  test("disabled remote classification spends nothing and does not prepare image bytes", async () => {
    environment.CLEF_ENABLED = false;
    await expect(
      evaluateClef({ imagePath: "missing-image.jpg", text: "post" })
    ).rejects.toThrow("disabled");
    expect(fetchRequests).toHaveLength(0);
    expect(await consumed()).toBe(0);
    expect(await redis.keys(`${prefix()}:${"*"}`)).toHaveLength(0);
  });

  test("optional safety assessment omits topic questions and cannot poison the full-decision cache", async () => {
    const safety = await evaluateClef({
      scope: "safety",
      text: "same content",
    });
    expect(
      Object.keys(fetchRequests[0]?.body.questions ?? {}).toSorted()
    ).toEqual(["explicit", "graphic_violence", "sexualized"]);
    expect(safety.tags).toEqual([]);
    const full = await evaluateClef({ text: "same content" });
    expect(fetchRequests).toHaveLength(2);
    expect(full.tags).toContain("anime");
    await evaluateClef({ scope: "safety", text: "same content" });
    expect(fetchRequests).toHaveLength(2);
  });
  test("uses the official typed response and caches repeated content", async () => {
    const first = await evaluateClef({
      text: "An ordinary anime illustration",
    });
    const second = await evaluateClef({
      text: "An ordinary anime illustration",
    });
    expect(fetchRequests).toHaveLength(1);
    expect(first).toEqual(second);
    expect(first.tags).toContain("anime");
    expect(clefSafetyVerdict(first).explicit).toBe(false);
    expect(await consumed()).toBeCloseTo((1200 * 3455) / 1_000_000, 6);
    expect(fetchRequests[0]?.url).toEndWith(
      "/ai/run/@cf/cloudflare/clef-flash"
    );
  });
  test("exhausted daily allowance defers without calling the provider", async () => {
    await redis.set(budgetKey(), environment.CLEF_DAILY_NEURONS);
    await expect(evaluateClef({ text: "another post" })).rejects.toBeInstanceOf(
      ClefDeferredError
    );
    expect(fetchRequests).toHaveLength(0);
  });
  test("rate limits cool down every caller and retain the request reservation", async () => {
    let calls = 0;
    globalThis.fetch = Object.assign(
      async () => {
        calls += 1;
        return await Promise.resolve(
          new Response("limited", {
            headers: { "retry-after": "120" },
            status: 429,
          })
        );
      },
      { preconnect: originalFetch.preconnect }
    );
    await expect(evaluateClef({ text: "first" })).rejects.toBeInstanceOf(
      ClefDeferredError
    );
    await expect(evaluateClef({ text: "second" })).rejects.toBeInstanceOf(
      ClefDeferredError
    );
    expect(calls).toBe(1);
    expect(await consumed()).toBe(85);
  });
});

test("backfill budget exhaustion reserves capacity for fresh uploads", async () => {
  await redis.set(`${budgetKey()}:backfill`, 2240);
  await expect(
    withAnalysisLane(true, () => evaluateClef({ text: "old backfill" }))
  ).rejects.toBeInstanceOf(ClefDeferredError);
  const fresh = await withAnalysisLane(false, () =>
    evaluateClef({ text: "fresh upload" })
  );
  expect(fresh.tags).toContain("anime");
});

test("commercial and editorial assessments use an isolated multimodal scope and background budget", async () => {
  const decision = await withAnalysisLane(true, () =>
    evaluateClef({ scope: "promotion", source: "external", text: "sample" })
  );
  expect(Object.keys(decision.probabilities).toSorted()).toEqual([
    "commercial",
    "creative",
    "editorial",
    "solicitation",
  ]);
  expect(decision.tags).toEqual([]);
  await evaluateClef({ scope: "safety", text: "sample" });
  expect(fetchRequests).toHaveLength(2);
  expect(await consumed()).toBeGreaterThan(0);
});
