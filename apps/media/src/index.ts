// Media pipeline worker entrypoint. Consumes the "media-scan" (ClamAV +
// hash + strip, abandoned-draft cleanup) and "media-process" (ffmpeg/
// derivative) BullMQ queues. Separate queues keep the pools from racing
// for each other's jobs, since BullMQ does no name-based routing. Runs in
// its own container so ffmpeg/AV failures can never take down auth or
// notification workers.
//
// All app modules are imported dynamically AFTER loadRootEnv(): src/runtime/env.ts
// validates at import time and must observe the final environment.

import type {
  MediaAnalyzeJobData,
  MediaCleanupJobData,
  MediaDeleteCascadeJobData,
  MediaScanJobData,
} from "@asm/media";

import { workerConnection } from "./queues/worker-connection";
import { loadRootEnv } from "./runtime/load-env";

if (import.meta.main) {
  loadRootEnv();

  const { initTelemetry, createLogger } = await import("@asm/logger");
  const telemetry = initTelemetry({ serviceName: "media" });
  const mediaLogger = createLogger({ serviceName: "media" });

  type Telemetry = ReturnType<typeof initTelemetry>;

  const {
    and,
    closeQueueConnections,
    getQueue,
    getMediaAnalysisCoverage,
    getMediaDeliveryMetrics,
    getPlaybackMetrics,
    redis,
    MEDIA_PROCESS_QUEUE,
    MEDIA_ANALYZE_QUEUE,
    MEDIA_SCAN_QUEUE,
    EXTERNAL_MEDIA_SAFETY_QUEUE,
    prisma,
  } = await import("@asm/db");
  const { isStorageBucketMissing, MEDIA_JOB_NAMES } =
    await import("@asm/media");
  const { Worker, DelayedError } = await import("bullmq");
  const { ClefDeferredError, withAnalysisLane } =
    await import("./analyze/classification/clef");
  const { ProviderBudgetDeferredError, providerBudgetSnapshot } =
    await import("./analyze/budget/provider-budget");
  const { OcrDeferredError } = await import("./analyze/extraction/ocr");
  const { EmbeddingDeferredError } =
    await import("./analyze/embedding/deferred");
  const { AnalysisSourceDeferredError } =
    await import("./analyze/sources/deferred");
  const { ClassifierDeferredError } =
    await import("./analyze/classification/deferred");
  const {
    configureAnalysisQueues,
    scheduleSafety,
    EXTERNAL_SAFETY_CONCURRENCY,
  } = await import("./queues/analysis-queues");
  const { processPostAnalyze } = await import("./jobs/analysis/analyze-post");
  const { processWorldPromotions } =
    await import("./jobs/safety/world-promotions");
  const { warmExternalMediaSafety } =
    await import("./jobs/safety/warm-external-media-safety");
  const { processMediaScan } = await import("./jobs/scanning/scan");
  const { assertClamAvReady, ClamAvUnavailableError } =
    await import("./pipeline/scan/clamav");
  const { processMedia } = await import("./jobs/processing/process");
  const { processStorageDeferral } =
    await import("./jobs/processing/storage-retry");
  const { processMediaCleanup } = await import("./jobs/maintenance/cleanup");
  const { processMediaAnalyze } = await import("./jobs/analysis/analyze");
  const { processExternalMediaSafety, ExternalMediaDownloadDeferredError } =
    await import("./jobs/safety/external-media-safety");
  const { processMediaDeleteCascade } = await import("./jobs/delete-cascade");
  const { workerEnv } = await import("./runtime/env");
  const { getS3 } = await import("./storage/s3");
  const { withTimeout } = await import("./pipeline/transcode/ffmpeg");
  const { mediaMetricSnapshot } = await import("./observability/metrics");
  const { registerSweepSchedulers } = await import("./maintenance/sweeps");
  const { createMediaFeedPublisher } =
    await import("./observability/feed-health");

  let running = true;
  const publishFeedHealth = createMediaFeedPublisher({
    classifierToken: workerEnv.CLASSIFIER_API_TOKEN,
    classifierUrl: workerEnv.CLASSIFIER_URL,
    enrichment: getQueue(MEDIA_ANALYZE_QUEUE),
    safety: getQueue(EXTERNAL_MEDIA_SAFETY_QUEUE),
    write: (key, value, unit, seconds) => redis.set(key, value, unit, seconds),
  });
  await configureAnalysisQueues({
    analyze: getQueue(MEDIA_ANALYZE_QUEUE),
    externalSafety: getQueue(EXTERNAL_MEDIA_SAFETY_QUEUE),
  });

  let publishingHealth = false;
  let classifierHealth: string | undefined;
  const reportFeedHealth = async () => {
    if (publishingHealth || !running) {
      return;
    }
    publishingHealth = true;
    try {
      const report = await publishFeedHealth();
      // Redis applies these limits across all media replicas, including after a restart.
      const budget = await scheduleSafety(
        getQueue(EXTERNAL_MEDIA_SAFETY_QUEUE),
        report.capacity
      );
      const healthKey = `${report.classifier}-${budget}`;
      if (healthKey !== classifierHealth) {
        mediaLogger.info(
          { ...report, budget, event: "feed.authority.media" },
          "Media feed capacity changed"
        );
        classifierHealth = healthKey;
      }
    } catch {
      // Expiring reports keep this reporter independent of queue and Redis recovery.
    } finally {
      publishingHealth = false;
    }
  };
  const feedHealthTimer = setInterval(reportFeedHealth, 10_000);
  feedHealthTimer.unref();
  void reportFeedHealth();

  const bullConnection = () => workerConnection(workerEnv.REDIS_URL);

  const externalSafetyWorker = new Worker(
    EXTERNAL_MEDIA_SAFETY_QUEUE,
    async (job) => {
      try {
        await withAnalysisLane(false, () =>
          processExternalMediaSafety(job.data)
        );
      } catch (error) {
        if (
          (error instanceof ClefDeferredError ||
            error instanceof ClassifierDeferredError ||
            error instanceof ExternalMediaDownloadDeferredError) &&
          job.token
        ) {
          await job.moveToDelayed(
            Math.min(error.retryAt, Date.now() + 15 * 60_000),
            job.token
          );
          throw new DelayedError();
        }
        throw error;
      }
    },
    {
      concurrency: EXTERNAL_SAFETY_CONCURRENCY,
      connection: bullConnection(),
      lockDuration: 120_000,
    }
  );
  externalSafetyWorker.on("error", (error) =>
    mediaLogger.warn(
      { error: String(error) },
      "External media safety queue unavailable"
    )
  );
  externalSafetyWorker.on("failed", (job, error) =>
    mediaLogger.warn(
      { error: String(error), jobId: job?.id },
      "External media remains withheld pending safety assessment"
    )
  );
  let safetyWarmupRunning = false;
  const warmSafety = async () => {
    if (safetyWarmupRunning) {
      return;
    }
    safetyWarmupRunning = true;
    try {
      if (await redis.set("asm:media:warm-safety:v1", "1", "PX", 4500, "NX")) {
        await warmExternalMediaSafety();
        await processWorldPromotions().catch(() =>
          mediaLogger.warn({}, "World promotion batch unavailable")
        );
      }
    } catch (error) {
      mediaLogger.warn(
        { error: String(error) },
        "External media safety warmup unavailable"
      );
    } finally {
      safetyWarmupRunning = false;
    }
  };
  const safetyWarmupTimer = setInterval(() => {
    void warmSafety();
  }, 5000);
  safetyWarmupTimer.unref();
  void warmSafety();

  // Two pools: scan is I/O-bound (ClamAV + hash + strip), process is
  // CPU/ffmpeg-bound. Splitting eliminates head-of-line where a burst of
  // 4-rung HLS encodes blocks scans for minutes.
  const scanWorker = new Worker(
    MEDIA_SCAN_QUEUE,
    async (job) => {
      switch (job.name) {
        case MEDIA_JOB_NAMES.scan: {
          try {
            return await processMediaScan(
              job.data as MediaScanJobData,
              job.stalledCounter
            );
          } catch (error) {
            if (!(error instanceof ClamAvUnavailableError) || !job.token) {
              throw error;
            }
            const retryAt =
              Date.now() + 60_000 + Math.floor(Math.random() * 30_000);
            try {
              await job.moveToDelayed(retryAt, job.token);
            } catch (deferralError) {
              mediaLogger.error(
                { error: String(deferralError), mediaId: job.data.mediaId },
                "Could not defer media scan after scanner failure"
              );
              throw error;
            }
            mediaLogger.warn(
              { error: error.message, mediaId: job.data.mediaId, retryAt },
              "Media scan deferred because ClamAV returned no verdict"
            );
            throw new DelayedError();
          }
        }
        case MEDIA_JOB_NAMES.cleanup: {
          return await processMediaCleanup(job.data as MediaCleanupJobData);
        }
        case MEDIA_JOB_NAMES.deleteCascade: {
          return await processMediaDeleteCascade(
            job.data as MediaDeleteCascadeJobData
          );
        }
        default: {
          throw new Error(`Unknown media job: ${job.name}`);
        }
      }
    },
    {
      concurrency: workerEnv.SCAN_CONCURRENCY,
      connection: bullConnection(),
      // Long enough that a 4-rung HLS post-process sequence on a later
      // job on the *process* worker does not stall the scan queue's lock.
      lockDuration: 30_000,
      stalledInterval: 30_000,
    }
  );

  const processWorker = new Worker(
    MEDIA_PROCESS_QUEUE,
    async (job) => {
      switch (job.name) {
        case MEDIA_JOB_NAMES.process: {
          const data = job.data as {
            mediaId: string;
            bucketDeferrals?: number;
          };
          try {
            return await processMedia(data);
          } catch (error) {
            const deferral = processStorageDeferral(
              error,
              data.bucketDeferrals
            );
            if (!job.token || !deferral) {
              throw error;
            }
            const { bucketDeferrals, retryAt } = deferral;
            await job.updateData({ ...data, bucketDeferrals });
            await job.moveToDelayed(retryAt, job.token);
            mediaLogger.warn(
              { jobId: job.id, retryAt },
              "Media processing deferred because the storage bucket is unavailable"
            );
            throw new DelayedError();
          }
        }
        case MEDIA_JOB_NAMES.analyze: {
          try {
            return await withAnalysisLane(
              Boolean(job.data.semanticRefresh),
              () => processMediaAnalyze(job.data as MediaAnalyzeJobData)
            );
          } catch (error) {
            if (
              error instanceof ClefDeferredError ||
              error instanceof OcrDeferredError ||
              error instanceof EmbeddingDeferredError ||
              error instanceof AnalysisSourceDeferredError ||
              error instanceof ProviderBudgetDeferredError
            ) {
              await job.moveToDelayed(error.retryAt, job.token);
              throw new DelayedError();
            }
            throw error;
          }
        }
        default: {
          throw new Error(`Unknown media job: ${job.name}`);
        }
      }
    },
    {
      concurrency: workerEnv.PROCESS_CONCURRENCY,
      connection: bullConnection(),
      // HLS ladder is sequential: 4 rungs * 15 min cap can approach 60 min.
      // Process worker needs a long lock so it isn't considered stalled.
      lockDuration: 5 * 60 * 1000,
      stalledInterval: 30_000,
    }
  );

  // Model/API latency must not occupy the slots that create playable media.
  // Keep the legacy analyze case above while pre-deploy jobs drain.
  const analyzeWorker = new Worker(
    MEDIA_ANALYZE_QUEUE,
    async (job) => {
      try {
        if (job.name === "post-analyze") {
          return await withAnalysisLane(Boolean(job.data.backfill), () =>
            processPostAnalyze(job.data as { postId: string })
          );
        }
        if (job.name !== MEDIA_JOB_NAMES.analyze) {
          throw new Error(`Unknown analyze job: ${job.name}`);
        }
        return await withAnalysisLane(Boolean(job.data.semanticRefresh), () =>
          processMediaAnalyze(job.data as MediaAnalyzeJobData)
        );
      } catch (error) {
        if (
          error instanceof ClefDeferredError ||
          error instanceof OcrDeferredError ||
          error instanceof EmbeddingDeferredError ||
          error instanceof AnalysisSourceDeferredError ||
          error instanceof ProviderBudgetDeferredError
        ) {
          await job.moveToDelayed(error.retryAt, job.token);
          const details = {
            jobId: job.id,
            reason: error.message,
            retryAt: error.retryAt,
          };
          if (
            error instanceof ProviderBudgetDeferredError &&
            error.reason !== "storage-unavailable"
          ) {
            mediaLogger.info(
              {
                ...details,
                budgetReason: error.reason,
                limit: error.limit,
                provider: error.provider,
                used: error.used,
              },
              "Media analysis waiting for worker budget reset"
            );
          } else {
            mediaLogger.warn(details, "Media analysis deferred");
          }
          throw new DelayedError();
        }
        throw error;
      }
    },
    {
      concurrency: 1,
      connection: bullConnection(),
      lockDuration: 5 * 60 * 1000,
    }
  );

  const queueNames = [
    MEDIA_SCAN_QUEUE,
    MEDIA_PROCESS_QUEUE,
    MEDIA_ANALYZE_QUEUE,
    EXTERNAL_MEDIA_SAFETY_QUEUE,
  ];
  const readQueueSnapshot = () =>
    Promise.all(
      queueNames.map(async (name) => {
        const queue = getQueue(name);
        const pending = await queue.getJobs(
          ["wait", "prioritized", "delayed"],
          0,
          99,
          true
        );
        return {
          counts: await queue.getJobCounts(
            "wait",
            "prioritized",
            "delayed",
            "active",
            "failed"
          ),
          name,
          pendingSampleSize: pending.length,
          sampledOldestPendingAgeMs: pending.length
            ? Math.max(...pending.map((job) => Date.now() - job.timestamp))
            : 0,
        };
      })
    );
  let previousCpu = process.cpuUsage();
  let previousSample = performance.now();
  let reporting = false;
  const operationalTimer = setInterval(async () => {
    if (reporting) {
      return;
    }
    reporting = true;
    try {
      const queues = await readQueueSnapshot();
      const cpu = process.cpuUsage(previousCpu);
      const elapsed = performance.now() - previousSample;
      previousCpu = process.cpuUsage();
      previousSample = performance.now();
      mediaLogger.info(
        {
          cpuPercent: ((cpu.user + cpu.system) / (elapsed * 1000)) * 100,
          externalRemoteClassificationEnabled: workerEnv.EXTERNAL_CLEF_ENABLED,
          latency: await mediaMetricSnapshot(),
          queues,
          remoteClassificationEnabled: workerEnv.CLEF_ENABLED,
          rssBytes: process.memoryUsage().rss,
        },
        "media worker operational summary"
      );
    } catch {
      mediaLogger.warn({}, "media worker operational metrics unavailable");
    } finally {
      reporting = false;
    }
  }, 60_000);
  operationalTimer.unref();

  // Terminal failure marking: once BullMQ exhausts attempts, the row must
  // leave SCANNING/PROCESSING so it cannot wedge forever. Retryable rows
  // were already released back to QUARANTINED by the handler.
  //
  // Later-stage exhaustion behaves differently on purpose: by the time
  // process/analyze run, the row is READY with verified bytes published -
  // the original is servable and attachable. Flipping such a row to FAILED
  // would take good content offline over a transcode/model hiccup, so the
  // failure is instead recorded on the row (failureCode/detail survives for
  // ops queries) and the derived-heal sweep keeps retrying derivatives.
  const handleFailed = async (
    job:
      | {
          id?: string;
          name?: string;
          data?: { mediaId?: string };
          attemptsMade: number;
          opts: { attempts?: number };
        }
      | undefined,
    error: unknown
  ) => {
    mediaLogger.error(
      {
        ...(isStorageBucketMissing(error)
          ? { bucket: workerEnv.ASMOB_BUCKET, errorCode: "NoSuchBucket" }
          : { error: String(error) }),
        jobId: job?.id,
        mediaId: job?.data?.mediaId,
        name: job?.name,
      },
      "media job failed"
    );
    const mediaId = job?.data?.mediaId;
    const isPolicyRejection =
      (error as { name?: string })?.name === "ResourceLimitError";
    const exhausted =
      isPolicyRejection ||
      (job !== undefined && job.attemptsMade >= (job.opts.attempts ?? 1));
    if (!mediaId || !exhausted) {
      if (isPolicyRejection) {
        // One-and-done: policy violation, no retry worth doing
        try {
          await (
            job as unknown as {
              moveToFailed?: (
                e: unknown,
                t: string,
                f: boolean
              ) => Promise<void>;
            }
          )?.moveToFailed?.(error, "0", true);
        } catch {
          // not in a Worker context — fall through
        }
      }
      return;
    }
    if (job?.name === MEDIA_JOB_NAMES.scan) {
      if (error instanceof ClamAvUnavailableError) {
        return;
      }
      await prisma.orm.public.PostMedia.where((media) =>
        and(media.id.eq(mediaId), media.status.in(["SCANNING", "QUARANTINED"]))
      )
        .updateAndCount({ failureCode: "scan-failed", status: "FAILED" })
        .catch((markError: unknown) => {
          mediaLogger.error(
            { error: String(markError) },
            "failed to mark FAILED"
          );
        });
      return;
    }
    if (
      job?.name === MEDIA_JOB_NAMES.process ||
      job?.name === MEDIA_JOB_NAMES.analyze
    ) {
      await prisma.orm.public.PostMedia.where((media) =>
        and(media.id.eq(mediaId), media.status.eq("READY"))
      )
        .updateAndCount({
          failureCode:
            job.name === MEDIA_JOB_NAMES.process ? "encode-failed" : "unknown",
          failureDetail: {
            message: String(error),
            stage: job.name,
          },
        })
        .catch((markError: unknown) => {
          mediaLogger.error(
            { error: String(markError) },
            "failed to record stage failure"
          );
        });
    }
  };

  scanWorker.on("failed", handleFailed);
  processWorker.on("failed", handleFailed);
  analyzeWorker.on("failed", handleFailed);
  analyzeWorker.on("error", (error) =>
    mediaLogger.error({ error: String(error) }, "analyze worker error")
  );

  // "error" fires on connection problems (Redis drops, auth failures) that
  // do not fail any specific job - without this listener a wedged worker
  // looks perfectly healthy while consuming nothing.
  scanWorker.on("error", (error) => {
    mediaLogger.error({ error: String(error) }, "scan worker error");
  });
  processWorker.on("error", (error) => {
    mediaLogger.error({ error: String(error) }, "process worker error");
  });

  // Self-healing watchdog + retention GC (daily sweeps).
  const sweepWorker = await registerSweepSchedulers(bullConnection());

  scanWorker.on("completed", (job) => {
    mediaLogger.debug({ jobId: job.id, name: job.name }, "scan completed");
  });
  processWorker.on("completed", (job) => {
    mediaLogger.debug({ jobId: job.id, name: job.name }, "media job completed");
  });

  // Liveness is separate from readiness so dependency outages do not look
  // healthy or force a restart loop while Redis/database recover.
  const healthServer = Bun.serve({
    async fetch(request) {
      if (new URL(request.url).pathname === "/metrics") {
        try {
          const queues = await Promise.all(
            [
              MEDIA_SCAN_QUEUE,
              MEDIA_PROCESS_QUEUE,
              MEDIA_ANALYZE_QUEUE,
              EXTERNAL_MEDIA_SAFETY_QUEUE,
            ].map(async (name) => {
              const queue = getQueue(name);
              const oldest = await queue.getJobs(
                ["wait", "prioritized", "delayed"],
                0,
                99,
                true
              );
              return {
                counts: await queue.getJobCounts(
                  "wait",
                  "prioritized",
                  "delayed",
                  "active",
                  "failed"
                ),
                name,
                pendingSampleSize: oldest.length,
                sampledOldestPendingAgeMs: oldest.length
                  ? Math.max(...oldest.map((job) => Date.now() - job.timestamp))
                  : 0,
              };
            })
          );
          return Response.json({
            coverage: await getMediaAnalysisCoverage(),
            delivery: await getMediaDeliveryMetrics(),
            latency: await mediaMetricSnapshot(),
            playback: await getPlaybackMetrics(),
            queues,
            quota: {
              dailyLimitNeurons: workerEnv.CLEF_DAILY_NEURONS,
              providers: await providerBudgetSnapshot(),
              reservedOrUsedNeurons: Number(
                await redis.get(
                  `media:clef:${workerEnv.CLOUDFLARE_ACCOUNT_ID}:neurons:${new Date().toISOString().slice(0, 10)}`
                )
              ),
            },
          });
        } catch {
          return Response.json(
            { error: "Metrics unavailable" },
            { status: 503 }
          );
        }
      }
      if (new URL(request.url).pathname === "/ready") {
        try {
          await withTimeout(
            Promise.all([
              redis.ping(),
              getS3().list({ maxKeys: 1 }),
              prisma.orm.public.PostMedia.select("id").limit(1).all(),
              assertClamAvReady(),
            ]),
            2000,
            "readiness timed out"
          );
          const ready =
            running &&
            scanWorker.isRunning() &&
            processWorker.isRunning() &&
            analyzeWorker.isRunning() &&
            externalSafetyWorker.isRunning();
          return Response.json(
            { status: ready ? "ready" : "not-ready" },
            { status: ready ? 200 : 503 }
          );
        } catch (error) {
          if (error instanceof ClamAvUnavailableError) {
            return Response.json(
              { reason: "scanner_unavailable", status: "not-ready" },
              { status: 503 }
            );
          }
          if (isStorageBucketMissing(error)) {
            return Response.json(
              { reason: "storage_bucket_missing", status: "not-ready" },
              { status: 503 }
            );
          }
          return Response.json({ status: "not-ready" }, { status: 503 });
        }
      }
      return Response.json({
        clamav: workerEnv.CLAMAV_HOST ? "configured" : "disabled",
        status: running ? "ok" : "shutting-down",
      });
    },
    port: workerEnv.HEALTH_PORT,
  });

  const shutdown = async () => {
    if (!running) {
      return;
    }
    running = false;
    clearInterval(feedHealthTimer);
    clearInterval(safetyWarmupTimer);
    clearInterval(operationalTimer);
    const forceExitTimer = setTimeout(() => {
      mediaLogger.warn({}, "media force exiting after shutdown timeout");
      process.exit(0);
    }, 3500);
    forceExitTimer.unref();

    mediaLogger.info({}, "media shutting down");
    healthServer.stop(true);
    await Promise.race([
      Promise.allSettled([
        scanWorker.close(),
        processWorker.close(),
        analyzeWorker.close(),
        externalSafetyWorker.close(),
        sweepWorker.close(),
      ]),
      Bun.sleep(2500),
    ]);
    await closeQueueConnections().catch(() => null);
    await (telemetry as Telemetry).shutdown().catch(() => null);
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);

  mediaLogger.info(
    {
      c2paSigningConfigured: Boolean(
        workerEnv.C2PA_STAMP_ENABLED &&
        workerEnv.C2PA_CERT_PATH &&
        workerEnv.C2PA_KEY_PATH
      ),
      clamav: workerEnv.CLAMAV_HOST ?? "disabled",
      externalRemoteClassificationEnabled: workerEnv.EXTERNAL_CLEF_ENABLED,
      healthPort: workerEnv.HEALTH_PORT,
      processConcurrency: workerEnv.PROCESS_CONCURRENCY,
      remoteClassificationEnabled: workerEnv.CLEF_ENABLED,
      scanConcurrency: workerEnv.SCAN_CONCURRENCY,
    },
    "media worker ready"
  );
}
