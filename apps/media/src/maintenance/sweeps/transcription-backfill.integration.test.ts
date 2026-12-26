import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import {
  closePrisma,
  closeQueueConnections,
  getQueue,
  MEDIA_ANALYZE_QUEUE,
  prisma,
  toPrismaDateTime,
} from "@asm/db";
import { Queue, QueueEvents } from "bullmq";

import { SEMANTIC_CLASSIFICATION_VERSION } from "../../analyze/state/semantic-version";
import { workerEnv } from "../../runtime/env";

const url = process.env.REDIS_URL;
if (process.env.ASM_TEST_CONTAINERS !== "1" || !url) {
  throw new Error("Run backfill tests with bun run test --integration.");
}
const connection = { maxRetriesPerRequest: null, url };

let enrichmentPasses = 0;
mock.module("./enrichment", () => ({
  enrichmentReconciliationSweep: () => {
    enrichmentPasses += 1;
    return Promise.resolve({ enqueued: 0 });
  },
}));

const {
  MAX_TRANSCRIPTION_BACKFILL_ATTEMPTS,
  TRANSCRIPTION_BACKFILL_RETRY_WINDOW_MS,
  registerSweepSchedulers,
  semanticClassificationBackfillSweep,
  transcriptionBackfillSweep,
} = await import("./index");

type MediaCreate = Parameters<typeof prisma.orm.public.PostMedia.create>[0];
const fixtureIds = new Set<string>();
const analysis = getQueue(MEDIA_ANALYZE_QUEUE);

function setWorkerConfig(
  overrides: Partial<
    Pick<
      typeof workerEnv,
      "BACKFILL_ENABLED" | "CLEF_ENABLED" | "GEMINI_API_KEY" | "WHISPER_ENABLED"
    >
  >
) {
  for (const [key, value] of Object.entries(overrides)) {
    Object.defineProperty(workerEnv, key, { configurable: true, value });
  }
}

const originalConfig = Object.getOwnPropertyDescriptors(workerEnv);
beforeEach(() => {
  setWorkerConfig({
    BACKFILL_ENABLED: true,
    CLEF_ENABLED: true,
    GEMINI_API_KEY: "fixture-only",
    WHISPER_ENABLED: true,
  });
});

async function media(overrides: Partial<MediaCreate> = {}) {
  const id = `000-backfill-${crypto.randomUUID()}`;
  fixtureIds.add(id);
  await prisma.orm.public.PostMedia.create({
    _type: "VIDEO",
    createdAt: toPrismaDateTime(new Date(Date.now() + 60_000)),
    id,
    mimeType: "video/mp4",
    status: "READY",
    url: "",
    ...overrides,
  });
  return id;
}

const analysisJob = (id: string) =>
  analysis.getJob(`analyze-${id}-semantic-refresh-v2`);

afterEach(async () => {
  Object.defineProperties(workerEnv, originalConfig);
  await prisma.orm.public.PostMedia.where((row) =>
    row.id.in([...fixtureIds])
  ).deleteAndCount();
  await Promise.all(
    [...fixtureIds].map(async (id) => {
      const job = await analysisJob(id);
      await job?.remove();
    })
  );
  fixtureIds.clear();
});

afterAll(async () => {
  await closeQueueConnections();
  await closePrisma();
});

test("fresh audio and video, and retryable older failures, get real analysis jobs", async () => {
  const elapsed = Date.now() - TRANSCRIPTION_BACKFILL_RETRY_WINDOW_MS - 1000;
  const candidates = await Promise.all([
    media(),
    media({ _type: "AUDIO", techMetadata: { container: "mp4" } }),
    media({
      techMetadata: {
        transcription: {
          attemptedAt: new Date(elapsed).toISOString(),
          attempts: 1,
          status: "failed",
        },
      },
    }),
  ]);
  await transcriptionBackfillSweep();
  const jobs = await Promise.all(candidates.map(analysisJob));
  expect(jobs).toEqual(
    candidates.map((mediaId) =>
      expect.objectContaining({ data: { mediaId, semanticRefresh: true } })
    )
  );
});

test("completed, uncaptionable, skipped, recent, and exhausted rows do not retry", async () => {
  const now = Date.now();
  const candidates = await Promise.all([
    ...["no_audio", "silent", "completed", "skipped"].map((status) =>
      media({ techMetadata: { transcription: { status } } })
    ),
    ...["silent", "skipped"].map((status) =>
      media({
        techMetadata: {
          analysisStages: { transcription: { status, version: 1 } },
        },
      })
    ),
    ...[false, true].flatMap((exhausted) => {
      const failure = {
        attemptedAt: new Date(
          now - (exhausted ? 24 * 60 * 60_000 : 30 * 60_000)
        ).toISOString(),
        attempts: exhausted ? MAX_TRANSCRIPTION_BACKFILL_ATTEMPTS : 1,
        status: "failed",
      };
      return [
        media({ techMetadata: { transcription: failure } }),
        media({ techMetadata: { analysisStages: { transcription: failure } } }),
      ];
    }),
    media({ captionsKey: "captions/already-present.vtt" }),
    media({ _type: "IMAGE" }),
    media({ status: "SCANNING" }),
  ]);
  await transcriptionBackfillSweep();
  const jobs = await Promise.all(candidates.map(analysisJob));
  expect(jobs.every((job) => job === undefined)).toBe(true);
});

test.each([
  { BACKFILL_ENABLED: false },
  { GEMINI_API_KEY: undefined },
  { WHISPER_ENABLED: false },
] as const)(
  "disabled transcription configuration %j never enqueues a candidate",
  async (overrides) => {
    const id = await media();
    setWorkerConfig(overrides);
    expect(await transcriptionBackfillSweep()).toEqual({ enqueued: 0 });
    expect(await analysisJob(id)).toBeUndefined();
  }
);

test("semantic refresh processes legacy versions and leaves current classifier results alone", async () => {
  const older = await media({ _type: "IMAGE" });
  const current = await media({
    _type: "IMAGE",
    techMetadata: {
      semanticClassificationVersion: SEMANTIC_CLASSIFICATION_VERSION,
    },
  });
  setWorkerConfig({ CLEF_ENABLED: false });
  expect(await semanticClassificationBackfillSweep()).toEqual({ enqueued: 0 });
  expect(await analysisJob(older)).toBeUndefined();
  setWorkerConfig({ CLEF_ENABLED: true });
  await semanticClassificationBackfillSweep();
  expect(await analysisJob(older)).toMatchObject({
    data: { mediaId: older, semanticRefresh: true },
  });
  expect(await analysisJob(current)).toBeUndefined();
});

test("worker restarts upsert real schedules and process backfills through BullMQ", async () => {
  const queue = new Queue("media-sweeps", { connection });
  const events = new QueueEvents("media-sweeps", { connection });
  const id = await media();
  enrichmentPasses = 0;
  await queue.pause();
  try {
    const first = await registerSweepSchedulers(connection);
    await first.close();
    const worker = await registerSweepSchedulers(connection);
    try {
      expect(await analysisJob(id)).toBeUndefined();
      expect(enrichmentPasses).toBe(0);
      expect(worker.opts).toMatchObject({
        concurrency: 1,
        lockDuration: 120_000,
        lockRenewTime: 15_000,
      });
      const schedules = await queue.getJobSchedulers();
      expect(schedules).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            every: 30 * 60_000,
            key: "media-transcription-backfill",
          }),
          expect.objectContaining({
            every: 30 * 60_000,
            key: "media-semantic-classification-backfill",
          }),
          expect.objectContaining({
            every: 60_000,
            key: "media-enrichment-reconcile",
          }),
        ])
      );
      expect(new Set(schedules.map((schedule) => schedule.key)).size).toBe(
        schedules.length
      );
      await Promise.all(
        schedules.map(
          (schedule) => schedule.key && queue.removeJobScheduler(schedule.key)
        )
      );
      await queue.drain(true);
      await events.waitUntilReady();
      const transcription = await queue.add("media-transcription-backfill", {});
      const enrichment = await queue.add("media-enrichment-reconcile", {});
      await queue.resume();
      await Promise.all([
        transcription.waitUntilFinished(events, 5000),
        enrichment.waitUntilFinished(events, 5000),
      ]);
      expect(await analysisJob(id)).toBeDefined();
      expect(enrichmentPasses).toBe(1);
    } finally {
      await worker.close();
    }
  } finally {
    await queue.resume();
    await events.close();
    await queue.close();
  }
}, 15_000);
