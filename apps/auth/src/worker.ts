// MUST stay the first import. See the note in server.ts: tsyringe (reached via
// the passkey stack) throws at module-eval time without Reflect.getMetadata,
// and the compiled binary evaluates the bundle graph before the entry body.
import "reflect-metadata";
import type { Worker } from "bullmq";

import { loadRootEnv } from "./env";
import {
  checkWorkerHealth,
  clearWorkerHealth,
  workerHealthPath,
  writeWorkerHealth,
} from "./worker/runtime/worker-health";
import {
  attachWorkerFailureReporting,
  createWorkerPulse,
  createWorkerShutdown,
  messageWorkerErrorFields,
  runMessageSearchJob,
  runPrivateWorkerJob,
} from "./worker/runtime/worker-lifecycle";
import {
  readMessageSearchWorkerFeatures,
  readMessageSearchWorkerRole,
  sweepMessageSearchWork,
} from "./worker/search/message-search-sweep";

function readWorkerInteger(
  name: string,
  fallback: number,
  maximum: number
): number {
  const parsed = Math.trunc(Number(process.env[name] ?? ""));
  if (!Number.isInteger(parsed) || parsed < 1) {
    return fallback;
  }
  return Math.min(parsed, maximum);
}

if (import.meta.main && process.argv.includes("--health-check")) {
  // The probe must never initialize telemetry, queues, environment files or database clients.
  const service =
    process.env.MESSAGE_SEARCH_WORKER_ONLY === "1"
      ? "message-search-worker"
      : "worker";
  process.exit(
    (await checkWorkerHealth(workerHealthPath(service), service)) ? 0 : 1
  );
}

if (import.meta.main) {
  loadRootEnv();
  const messageSearchWorkerRole = readMessageSearchWorkerRole({
    MESSAGE_SEARCH_WORKER_ENABLED: process.env.MESSAGE_SEARCH_WORKER_ENABLED,
    MESSAGE_SEARCH_WORKER_ONLY: process.env.MESSAGE_SEARCH_WORKER_ONLY,
  });
  const messageSearchFeatures = readMessageSearchWorkerFeatures({
    MESSAGE_SEARCH_INDEXING_ENABLED:
      process.env.MESSAGE_SEARCH_INDEXING_ENABLED,
    MESSAGE_SEARCH_BACKFILL_ENABLED:
      process.env.MESSAGE_SEARCH_BACKFILL_ENABLED,
    MESSAGE_SEARCH_COUNT_ENABLED: process.env.MESSAGE_SEARCH_COUNT_ENABLED,
  });

  const workerServiceName = messageSearchWorkerRole.only
    ? "message-search-worker"
    : "worker";
  const { getTelemetryApi, initTelemetry, createLogger } =
    await import("@asm/logger");
  const telemetry = initTelemetry({
    serviceName: workerServiceName,
    version: "1.0.0",
  });
  const safetyMeter = getTelemetryApi().meter;
  const expiryFailures = safetyMeter.createCounter(
    "asm.safety.expiry.failures"
  );
  const queueDepth = safetyMeter.createGauge("asm.safety.queue.depth");
  const oldestPending = safetyMeter.createGauge("asm.safety.queue.oldest", {
    unit: "s",
  });
  const logger = createLogger({ serviceName: workerServiceName });
  const {
    createMessageSearchWorkerMetricSink,
    safelyRecordMessageSearchWorkerMetric,
  } = await import("./worker/search/message-search-metrics");
  const messageSearchMetrics = createMessageSearchWorkerMetricSink();

  const {
    ensureStreamGroups,
    CHAT_LIFECYCLE_QUEUE,
    CHAT_EXPORT_QUEUE,
    eraseExpiredChatBatch,
    processNextChatExport,
    eraseExpiredChatExports,
    enqueueMessageSearchCount,
    enqueueMessageSearchBackfill,
    enqueueMessageSearchBackfillOutbox,
    enqueueMessageSearchOutbox,
    enqueueMessageUnreadCounter,
    expireStaleMessageSearchCounts,
    listRunnableMessageSearchCounts,
    listRunnableMessageSearchBackfills,
    listRunnableMessageUnreadCounters,
    listRunnableMessageSearchOutbox,
    readSafetyBacklog,
    expireSafetyEvidence,
    recordExpiredRestrictions,
    enqueueNotificationCreated,
    sweepAccountDeletions,
    registerMaintenanceSchedulers,
    createBullConnection,
    MESSAGE_SEARCH_MAX_ATTEMPTS,
    recordMessageSearchOutboxFailure,
    NOTIFICATIONS_QUEUE,
    MESSAGE_UNREAD_COUNTER_QUEUE,
  } = await import("@asm/db");
  const { Worker: QueueWorker } = await import("bullmq");
  type QueueWorkerType = Worker;
  const { consumeViewStream } = await import("./worker/flush/view-flush");
  const { consumeShareStream } = await import("./worker/flush/share-flush");
  const { flushTrendingScores } =
    await import("./worker/flush/trending-score-flush");
  const {
    processPostDeleted,
    processNotificationCreated,
    processNotificationDeleted,
    processInactiveUsersSweep,
    processExpiredUsernameAliases,
    processHnRefresh,
    processExpiredTokens,
    processShitposterCheck,
    processPublishedNotificationCleanup,
    processBadgeSweep,
    processPublishedNotificationsSweep,
  } = await import("./worker/runtime/jobs");
  const { healCredentialAccounts } =
    await import("./worker/accounts/account-heal");
  const { processMessagePush } =
    await import("./worker/messaging/message-push");
  const {
    clearMessageSearchKeyCache,
    processMessageSearchBackfill,
    processMessageSearchOutbox,
  } = await import("./worker/search/message-search-index");
  const { dispatchMessageSearchBackfillJob } =
    await import("./worker/search/message-search-queue");
  const { processMessageSearchCount } =
    await import("./worker/search/message-search-count");
  const { closeMessageSearchPool, closePrisma, reconcileMessageUnreadCounter } =
    await import("@asm/db");

  const workers: QueueWorkerType[] = [];
  let viewLoopPromise: Promise<void> | undefined;
  let shareLoopPromise: Promise<void> | undefined;
  let heartbeatTimer: ReturnType<typeof setInterval> | undefined;
  let messageSearchSweepTimer: ReturnType<typeof setInterval> | undefined;
  let running = true;
  const healthPath = workerHealthPath(workerServiceName);
  let heartbeatPulse: ReturnType<typeof createWorkerPulse> | undefined;
  let sweepPulse: ReturnType<typeof createWorkerPulse> | undefined;
  const registerQueueWorker = <T extends Worker>(worker: T): T => {
    attachWorkerFailureReporting(worker, (fields, message) =>
      logger.error(fields, message)
    );
    // Register immediately so startup failures also participate in shutdown.
    workers.push(worker);
    return worker;
  };

  const healCredentialAccountsBestEffort = async () => {
    try {
      await healCredentialAccounts(logger);
    } catch (error) {
      logger.error({ error }, "boot credential-account heal failed");
    }
  };

  const start = async () => {
    if (!messageSearchWorkerRole.only) {
      await ensureStreamGroups();
      await registerMaintenanceSchedulers();
      void healCredentialAccountsBestEffort();
    }

    if (!messageSearchWorkerRole.only) {
      // Stream consumers (blocking loops, one per stream).
      const runViewLoop = consumeViewStream.bind(
        null,
        `view-worker-${process.pid}`,
        logger
      );
      const runShareLoop = consumeShareStream.bind(
        null,
        `share-worker-${process.pid}`,
        logger
      );

      const runViewLoopWithRecovery = async () => {
        // eslint-disable-next-line no-unmodified-loop-condition -- running is flipped false by shutdown()
        while (running) {
          try {
            // eslint-disable-next-line no-await-in-loop -- blocking stream consumer reads sequentially
            await runViewLoop();
          } catch (error) {
            logger.error(
              {
                error,
                stack: error instanceof Error ? error.stack : undefined,
              },
              "view stream consumer failed"
            );
            // eslint-disable-next-line no-await-in-loop -- retry backoff must delay before the next read
            await Bun.sleep(1000);
          }
        }
      };

      const runShareLoopWithRecovery = async () => {
        // eslint-disable-next-line no-unmodified-loop-condition -- running is flipped false by shutdown()
        while (running) {
          try {
            // eslint-disable-next-line no-await-in-loop -- blocking stream consumer reads sequentially
            await runShareLoop();
          } catch (error) {
            logger.error(
              {
                error,
                stack: error instanceof Error ? error.stack : undefined,
              },
              "share stream consumer failed"
            );
            // eslint-disable-next-line no-await-in-loop -- retry backoff must delay before the next read
            await Bun.sleep(1000);
          }
        }
      };

      // Stream consumers run as blocking loops. They exit when `running` flips
      // false in shutdown, so we keep the promises and await them on close.
      viewLoopPromise = runViewLoopWithRecovery();
      shareLoopPromise = runShareLoopWithRecovery();
    }

    const connection = createBullConnection();

    const sweepMessageSearchOutbox = async () => {
      if (!running) {
        return;
      }
      await sweepMessageSearchWork(messageSearchFeatures, {
        enqueueBackfill: enqueueMessageSearchBackfill,
        enqueueBackfillOutbox: enqueueMessageSearchBackfillOutbox,
        enqueueCount: enqueueMessageSearchCount,
        enqueueLiveOutbox: enqueueMessageSearchOutbox,
        enqueueUnreadCounter: (task) =>
          enqueueMessageUnreadCounter(task.conversationId, task.userId),
        expireStaleCounts: expireStaleMessageSearchCounts,
        listPendingOutbox: (limit, includeBackfill) =>
          listRunnableMessageSearchOutbox({
            includeBackfill,
            limit,
            maxAttempts: MESSAGE_SEARCH_MAX_ATTEMPTS,
          }),
        listRunnableBackfills: listRunnableMessageSearchBackfills,
        listRunnableCounts: listRunnableMessageSearchCounts,
        listRunnableUnreadCounters: listRunnableMessageUnreadCounters,
      });
    };

    if (messageSearchWorkerRole.enabled) {
      const recordOutboxFailure = async (outboxId: string): Promise<void> => {
        try {
          const attempts = await recordMessageSearchOutboxFailure(
            outboxId,
            MESSAGE_SEARCH_MAX_ATTEMPTS
          );
          if (attempts !== MESSAGE_SEARCH_MAX_ATTEMPTS) {
            return;
          }
          safelyRecordMessageSearchWorkerMetric(messageSearchMetrics, {
            durationMs: 0,
            job: "live-index",
            outcome: "repair",
          });
          logger.error(
            { attempts, outboxId },
            "DM search outbox item moved to the durable repair backlog"
          );
        } catch {
          logger.error(
            { outboxId },
            "Failed to persist a DM search outbox retry"
          );
        }
      };
      const trackOutboxFailures = (worker: Worker) => {
        worker.on("failed", (job) => {
          const outboxId =
            typeof job?.data?.outboxId === "string" ? job.data.outboxId : null;
          if (!outboxId) {
            return;
          }
          void recordOutboxFailure(outboxId);
        });
      };
      if (messageSearchFeatures.indexing !== false) {
        const liveSearchWorker = new QueueWorker(
          "message-search-live",
          (job) =>
            runMessageSearchJob(() =>
              processMessageSearchOutbox(
                job.data.outboxId,
                logger,
                messageSearchMetrics
              )
            ),
          { concurrency: 2, connection }
        );
        trackOutboxFailures(liveSearchWorker);
        registerQueueWorker(liveSearchWorker);
      }
      if (messageSearchFeatures.backfill) {
        const backfillSearchWorker = new QueueWorker(
          "message-search-backfill",
          (job) =>
            runMessageSearchJob(() =>
              dispatchMessageSearchBackfillJob(job, {
                enqueueConversationBackfill: enqueueMessageSearchBackfill,
                indexOutbox: (outboxId) =>
                  processMessageSearchOutbox(
                    outboxId,
                    logger,
                    messageSearchMetrics
                  ),
                processConversationBackfill: async (conversationId) => {
                  const result = await processMessageSearchBackfill(
                    conversationId,
                    logger,
                    messageSearchMetrics
                  );
                  return result.nextCursorMessageId;
                },
              })
            ),
          { concurrency: 1, connection }
        );
        trackOutboxFailures(backfillSearchWorker);
        registerQueueWorker(backfillSearchWorker);
      }
      if (messageSearchFeatures.counts) {
        registerQueueWorker(
          new QueueWorker(
            "message-search-count",
            (job) =>
              runMessageSearchJob(() =>
                processMessageSearchCount(
                  job.data.requestId,
                  logger,
                  messageSearchMetrics
                )
              ),
            { concurrency: 1, connection }
          )
        );
      }
      // eslint-disable-next-line promise/prefer-await-to-callbacks -- the pulse owns asynchronous failure reporting
      sweepPulse = createWorkerPulse(
        sweepMessageSearchOutbox,
        (requestFailure) => {
          logger.error(
            messageWorkerErrorFields(requestFailure),
            "message search outbox sweep failed"
          );
        }
      );
    }

    if (!messageSearchWorkerRole.only) {
      registerQueueWorker(
        new QueueWorker(
          CHAT_LIFECYCLE_QUEUE,
          () =>
            runPrivateWorkerJob(async () => {
              const started = Date.now();
              for (
                let batch = 0;
                batch < 50 && Date.now() - started < 5000;
                batch += 1
              ) {
                // oxlint-disable-next-line no-await-in-loop -- Claim each bounded batch after the prior one commits.
                const result = await eraseExpiredChatBatch();
                if (!result.messages && !result.incognito && !result.viewOnce) {
                  break;
                }
              }
              await eraseExpiredChatExports();
            }, "Chat cleanup unavailable"),
          { concurrency: 1, connection }
        )
      );
      registerQueueWorker(
        new QueueWorker(
          CHAT_EXPORT_QUEUE,
          () =>
            runPrivateWorkerJob(async () => {
              await processNextChatExport();
            }, "Chat export unavailable"),
          { concurrency: 1, connection, lockDuration: 120_000 }
        )
      );
      registerQueueWorker(
        new QueueWorker(
          MESSAGE_UNREAD_COUNTER_QUEUE,
          async (job) => {
            const conversationId = job.data?.conversationId;
            const userId = job.data?.userId;
            if (
              typeof conversationId !== "string" ||
              conversationId.length === 0 ||
              typeof userId !== "string" ||
              userId.length === 0
            ) {
              throw new Error("Invalid message unread counter job");
            }
            await reconcileMessageUnreadCounter({ conversationId, userId });
          },
          { concurrency: 1, connection }
        )
      );
      registerQueueWorker(
        new QueueWorker(
          "content-events",
          (job) => {
            switch (job.name) {
              case "post-deleted": {
                return processPostDeleted(job.data, logger);
              }
              case "notification-created": {
                return processNotificationCreated(job.data, logger);
              }
              case "notification-deleted": {
                return processNotificationDeleted(job.data);
              }
              case "shitposter-check": {
                return processShitposterCheck(job.data, logger);
              }
              default: {
                throw new Error(`Unknown content event: ${job.name}`);
              }
            }
          },
          { connection }
        )
      );

      const notificationWorker = registerQueueWorker(
        new QueueWorker(
          NOTIFICATIONS_QUEUE,
          async (job) => {
            if (job.name === "notification-created") {
              return await processNotificationCreated(job.data, logger);
            }
            if (job.name === "message-push") {
              return await processMessagePush(job.data, logger);
            }
            throw new Error(`Unknown notification event: ${job.name}`);
          },
          {
            concurrency: readWorkerInteger(
              "NOTIFICATION_WORKER_CONCURRENCY",
              8,
              32
            ),
            connection,
            limiter: {
              duration: 1000,
              max: readWorkerInteger("NOTIFICATION_WORKER_RATE_MAX", 40, 200),
            },
          }
        )
      );

      // The "media" queue is consumed by apps/media since the
      // pipeline worker split; auth no longer touches media jobs.

      registerQueueWorker(
        new QueueWorker(
          "maintenance",
          async (job) => {
            switch (job.name) {
              case "hn-refresh": {
                return processHnRefresh();
              }
              case "expired-tokens": {
                return processExpiredTokens(logger);
              }
              case "expired-username-aliases": {
                return processExpiredUsernameAliases(logger);
              }
              case "safety-expiry": {
                const [purged, notices] = await Promise.all([
                  expireSafetyEvidence(),
                  recordExpiredRestrictions(),
                ]).catch((error) => {
                  expiryFailures.add(1);
                  throw error;
                });

                await Promise.all(
                  notices.map((notice) =>
                    enqueueNotificationCreated(notice.recipientId, notice.id)
                  )
                );
                const backlog = await readSafetyBacklog();
                queueDepth.record(backlog.depth);
                oldestPending.record(backlog.oldestSeconds);
                return { purged, expired: notices.length };
              }
              case "account-deletions": {
                return sweepAccountDeletions();
              }
              case "inactive-users": {
                return processInactiveUsersSweep(logger);
              }
              case "cleanup-published-notification": {
                return processPublishedNotificationCleanup(job.data, logger);
              }
              case "cleanup-published-notifications": {
                return processPublishedNotificationsSweep(logger);
              }
              case "badge-sweep": {
                return processBadgeSweep(logger);
              }
              case "heal-credential-accounts": {
                return healCredentialAccounts(logger);
              }
              case "trending-scores": {
                const startedAtMs = Date.now();
                try {
                  return await flushTrendingScores(logger);
                } finally {
                  logger.info(
                    { durationMs: Date.now() - startedAtMs },
                    "trending-scores job finished"
                  );
                }
              }
              default: {
                throw new Error(`Unknown maintenance job: ${job.name}`);
              }
            }
          },
          { connection }
        )
      );

      notificationWorker.on("completed", (job) => {
        logger.info(
          {
            attemptsMade: job.attemptsMade,
            durationMs:
              typeof job.processedOn === "number" && job.timestamp
                ? job.processedOn - job.timestamp
                : undefined,
            job: job.name,
          },
          "notification job completed"
        );
      });

      notificationWorker.on("failed", (job, requestFailure) => {
        logger.error(
          {
            attemptsMade: job?.attemptsMade,
            error: requestFailure,
            job: job?.name,
          },
          "notification job failed after retries"
        );
      });
    }

    await Promise.all(workers.map((worker) => worker.waitUntilReady()));
    if (!running) {
      return;
    }
    heartbeatPulse = createWorkerPulse(
      async () => {
        if (!running) {
          return;
        }
        // Check each process-owned queue connection; a different replica cannot mask an outage.
        const connectionsReady = await Promise.all(
          workers.map(async (worker) => {
            const backend = worker.getBackend();
            const client = await backend.client;
            const blockingClient = await backend.blockingClient;
            return (
              worker.isRunning() &&
              client.status === "ready" &&
              blockingClient?.status === "ready"
            );
          })
        );
        if (connectionsReady.some((ready) => !ready)) {
          await clearWorkerHealth(healthPath);
          return;
        }
        const { redis } = await import("@asm/db");
        const heartbeatValue = String(Date.now());
        const heartbeats: Promise<unknown>[] = [];
        if (!messageSearchWorkerRole.only) {
          heartbeats.push(
            redis.set("worker:heartbeat", heartbeatValue, "EX", 30)
          );
        }
        if (messageSearchWorkerRole.enabled) {
          heartbeats.push(
            redis.set(
              "worker:message-search:heartbeat",
              heartbeatValue,
              "EX",
              30
            )
          );
        }
        await Promise.all(heartbeats);
        if (running) {
          await writeWorkerHealth(healthPath, workerServiceName);
        }
      },
      // eslint-disable-next-line promise/prefer-await-to-callbacks -- asynchronous pulse error observer
      (requestFailure) => {
        logger.error(
          messageWorkerErrorFields(requestFailure),
          "worker heartbeat failed"
        );
      }
    );
    await heartbeatPulse.run();
    if (!running) {
      return;
    }
    heartbeatTimer = setInterval(() => {
      void heartbeatPulse?.run();
    }, 10_000);
    if (sweepPulse) {
      void sweepPulse.run();
      messageSearchSweepTimer = setInterval(() => {
        void sweepPulse?.run();
      }, 10_000);
    }

    logger.info(
      {
        backfillEnabled: messageSearchFeatures.backfill,
        countsEnabled: messageSearchFeatures.counts,
        messageSearchWorkerEnabled: messageSearchWorkerRole.enabled,
        messageSearchWorkerOnly: messageSearchWorkerRole.only,
      },
      "message search workers configured"
    );
    logger.info("worker started");
  };

  const shutdown = createWorkerShutdown({
    drain: async () => {
      await clearWorkerHealth(healthPath);
      await Promise.allSettled([
        ...workers.map((worker) => worker.close()),
        heartbeatPulse?.dispose(),
        sweepPulse?.dispose(),
        viewLoopPromise,
        shareLoopPromise,
      ]);
      // An in-flight heartbeat may finish during draining; remove its last write as well.
      await clearWorkerHealth(healthPath);
      clearMessageSearchKeyCache();
      await Promise.allSettled([
        closeMessageSearchPool(),
        closePrisma(),
        telemetry.shutdown(),
      ]);
    },
    stop: () => {
      running = false;
      if (heartbeatTimer) {
        clearInterval(heartbeatTimer);
      }
      if (messageSearchSweepTimer) {
        clearInterval(messageSearchSweepTimer);
      }
    },
    timeoutMs:
      process.env.NODE_ENV === "development"
        ? 3000
        : readWorkerInteger("WORKER_SHUTDOWN_TIMEOUT_MS", 30_000, 120_000),
  });

  let exitRequested = false;
  const requestShutdown = async (signal: string, failed = false) => {
    if (exitRequested) {
      return;
    }
    exitRequested = true;
    const forceExitTimer = setTimeout(() => {
      logger.warn({ signal }, "worker force exiting after shutdown timeout");
      process.exit(failed ? 1 : 0);
    }, 4000);
    forceExitTimer.unref();

    logger.info({ signal }, "shutting down worker");
    try {
      const outcome = await shutdown();
      if (outcome === "timed-out") {
        logger.warn(
          "worker shutdown deadline reached; durable work will be retried"
        );
      }
      process.exit(failed || outcome === "timed-out" ? 1 : 0);
    } catch (error) {
      logger.error(messageWorkerErrorFields(error), "worker shutdown failed");
      process.exit(1);
    }
  };
  process.on("SIGINT", () => {
    void requestShutdown("SIGINT");
  });
  process.on("SIGTERM", () => {
    void requestShutdown("SIGTERM");
  });

  try {
    await clearWorkerHealth(healthPath);
    await start();
  } catch (error) {
    logger.error(messageWorkerErrorFields(error), "worker startup failed");
    await requestShutdown("startup", true);
  }
}
