import { expect, mock, test } from "bun:test";

const enqueue = mock();
const createQueue = mock(() => ({
  getJobCounts: () => ({ waiting: 0 }),
  close: mock(),
}));
const posts = {
  select: () => posts,
  where: () => posts,
  orderBy: () => posts,
  limit: () => posts,
  all: () => [{ id: "eligible", content: "sample" }],
};
mock.module("bullmq", () => ({ Queue: createQueue }));
mock.module("@asm/db", () => ({
  MEDIA_ANALYZE_QUEUE: "test-analysis",
  and: mock(),
  enqueuePostAnalyze: enqueue,
  indexPostEmbedding: mock(),
  prisma: { orm: { public: { Posts: posts } } },
  redis: { get: mock() },
}));
const workerEnv = {
  BACKFILL_ENABLED: true,
  CLASSIFY_ENABLED: true,
  CLEF_ENABLED: false,
  CLOUDFLARE_ACCOUNT_ID: "configured",
  CLOUDFLARE_API_TOKEN: "configured",
};
mock.module("../../runtime/env", () => ({ workerEnv }));
const fail = mock(() => {
  throw new Error("cache unavailable");
});
mock.module("./promotion-backfill", () => ({ promotionBackfill: fail }));
mock.module("../../observability/log", () => ({
  mediaLogger: { warn: mock() },
}));
mock.module("../../analyze/embedding/embedding", () => ({
  embeddingModelId: () => "test-model",
}));
mock.module("../../jobs/analysis/analyze-post", () => ({
  retryPromotionWrites: fail,
  postAnalysisFingerprint: () => "test-fingerprint",
}));
const { postClassificationSweep } = await import("./post-classification");

test("provider credentials alone cannot enable remote post backfills", async () => {
  expect(await postClassificationSweep()).toEqual({ enqueued: 0 });
  expect(createQueue).not.toHaveBeenCalled();
  expect(enqueue).not.toHaveBeenCalled();
});

test("a failed promotion retry and backfill cannot block native reconciliation", async () => {
  fail.mockClear();
  Object.assign(workerEnv, {
    CLEF_ENABLED: true,
    CLASSIFIER_URL: "configured",
    CLASSIFIER_API_TOKEN: "configured",
  });
  expect(await postClassificationSweep()).toEqual({ enqueued: 1 });
  expect(fail).toHaveBeenCalledTimes(2);
  expect(enqueue).toHaveBeenCalledWith("eligible", { backfill: true });
});
