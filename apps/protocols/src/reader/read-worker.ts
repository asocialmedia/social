import { timingSafeEqual } from "node:crypto";

import type { BlueskyClient } from "@asm/protocols/bluesky";
import { Elysia } from "elysia";
import type RedisConnection from "ioredis";

import { version } from "../../package.json";
import type { ProtocolIngestionQueue } from "../ingestion/ingestion-queue";
import type { ProtocolsConfig } from "../runtime/config";
import {
  createProtocolObserver,
  observeRequest,
  requestId,
} from "../runtime/observability";
import type { ProtocolLogger } from "../runtime/observability";
import {
  approvePublicSubjects,
  mastodonSubjectPages,
  subjectDepthHeader,
} from "./mastodon-subjects";
import {
  publicReadOperation,
  publicReadHeaders,
  publicReadTarget,
} from "./read-worker-policy";
import { createWorkerReader } from "./worker-reader";

export function createReadWorkerApp(options: {
  token: string;
  id: string;
  concurrency?: number;
  logger: ProtocolLogger;
  fetch?: (url: string, init: RequestInit) => Promise<Response>;
  now?: () => number;
  background?: () => unknown;
}) {
  const reader = createWorkerReader({
    ...options,
    observe: createProtocolObserver(options.logger),
  });
  const authorized = (request: Request) => {
    const actual = Buffer.from(request.headers.get("authorization") ?? "");
    const expected = Buffer.from(`Bearer ${options.token}`);
    return (
      actual.length === expected.length && timingSafeEqual(actual, expected)
    );
  };
  const app = new Elysia({
    name: "asm.protocols.read-worker",
    serve: { maxRequestBodySize: 1024 },
  })
    .onError(({ set }) => {
      set.status = 500;
      return { error: "worker_failed" };
    })
    .get("/health", () => ({
      mode: "read-worker",
      service: "protocols",
      status: reader.status().draining ? "draining" : "ok",
      version,
    }))
    .get("/ready", ({ request }) => {
      if (!authorized(request)) {
        return Response.json({ error: "unauthorized" }, { status: 401 });
      }
      return Response.json(
        {
          active: reader.status().active,
          capacity: options.concurrency ?? 8,
          id: options.id,
          ingestion: options.background?.(),
          mode: "read-worker",
          version,
        },
        {
          headers: { "cache-control": "no-store", "x-asm-read-worker": "1" },
          status: reader.status().draining ? 503 : 200,
        }
      );
    })
    .get("/v1/worker/read", async ({ request }) => {
      if (!authorized(request)) {
        return Response.json(
          { error: "unauthorized" },
          { headers: { "x-asm-read-worker": "1" }, status: 401 }
        );
      }
      const target = publicReadTarget(
        new URL(request.url).searchParams.get("url") ?? ""
      );
      if (!target) {
        return Response.json(
          { error: "invalid_target" },
          { headers: { "x-asm-read-worker": "1" }, status: 400 }
        );
      }
      return await observeRequest(
        `worker.${publicReadOperation(target)}`,
        request,
        requestId(request),
        options.logger,
        async () => {
          if (
            request.headers.get(subjectDepthHeader) === "40" &&
            /^https:\/\/mastodon\.social\/api\/v1\/timelines\/tag\/[^/?]+\?local=true&limit=20$/u.test(
              target.href
            )
          ) {
            approvePublicSubjects([
              decodeURIComponent(target.pathname.split("/").at(-1) ?? ""),
            ]);
          }
          const subject =
            request.headers.get(subjectDepthHeader) === "40"
              ? mastodonSubjectPages(target)
              : undefined;
          const response = await reader.fetch(subject?.full ?? target.href, {
            headers: publicReadHeaders(request.headers),
            signal: request.signal,
          });
          // Carry controlled failures inside a successful response so edge proxies preserve their body and provenance.
          if (
            request.headers.get("x-asm-worker-envelope") === "1" &&
            response.status >= 500
          ) {
            const headers = new Headers(response.headers);
            headers.set("x-asm-upstream-status", String(response.status));
            return new Response(response.body, { headers, status: 200 });
          }
          return response;
        }
      );
    });
  return { app, drain: reader.drain, fetch: reader.fetch };
}

export async function startReadWorker(
  config: ProtocolsConfig,
  logger: ProtocolLogger & { flush: () => void },
  telemetry: { shutdown: () => Promise<void> }
) {
  if (!config.workerToken) {
    throw new Error("Read worker requires PROTOCOLS_WORKER_TOKEN");
  }
  let ingestion: ProtocolIngestionQueue | undefined;
  let storage: RedisConnection | undefined;
  let hydrationClient: BlueskyClient | undefined;
  let closeHydrationReads: (() => void) | undefined;
  const worker = createReadWorkerApp({
    background: () => ingestion?.status(),
    concurrency: config.workerConcurrency,
    id: config.workerId,
    logger,
    token: config.workerToken,
  });
  if (config.ingestionQueueEnabled && config.redisUrl) {
    const { default: Redis } = await import("ioredis");
    const { BlueskyClient } = await import("@asm/protocols/bluesky");
    const { RedisInventoryStore } =
      await import("../discovery/discovery-inventory-store");
    const { createIngestionQueue } =
      await import("../ingestion/ingestion-queue");
    const { createHydrationReader, hydrateDiscoveryBatch } =
      await import("../discovery/discovery-ingestion");
    const { INVENTORY_EVENTS_CHANNEL } =
      await import("@asm/protocols/discovery");
    storage = new Redis(config.redisUrl, {
      commandTimeout: 2000,
      connectTimeout: 3000,
      enableOfflineQueue: false,
      maxRetriesPerRequest: 1,
      retryStrategy: (attempt) => Math.min(attempt * 250, 5000),
    });
    let warnedAt = 0;
    storage.on("error", () => {
      if (Date.now() - warnedAt > 30_000) {
        warnedAt = Date.now();
        logger.warn(
          { event: "worker.storage_unavailable", node: config.workerId },
          "Ingestion Redis unavailable; public reads remain available"
        );
      }
    });
    const connection = storage;
    const client = new BlueskyClient({
      // This worker does not own stream invalidations; each batch must read current source state.
      cache: {
        clear: () => {
          // There are no retained source snapshots to clear.
        },
        get: () => null,
        set: () => {
          // Source snapshots must not outlive the batch that fetched them.
        },
      },
      fetch: worker.fetch,
      maxConcurrentRequests: config.workerConcurrency,
      maxRetries: 0,
      observe: createProtocolObserver(logger),
      timeoutMs: 2500,
    });
    hydrationClient = client;
    // Both hydration jobs share one budget, reserving transport slots for interactive reads.
    const hydrationReads = createHydrationReader(
      client,
      Math.max(1, Math.floor((config.workerConcurrency - 2) / 2))
    );
    closeHydrationReads = hydrationReads.close;
    const store = new RedisInventoryStore(connection);
    ingestion = createIngestionQueue({
      concurrency: 2,
      coordinator: false,
      hydrate: (ids, startedAt) =>
        hydrateDiscoveryBatch(
          {
            client: hydrationReads.client,
            publish: (committedIds) =>
              connection.publish(
                INVENTORY_EVENTS_CHANNEL,
                JSON.stringify(committedIds)
              ),
            store,
          },
          ids,
          startedAt
        ),
      logger,
      node: config.workerId,
      redis: connection,
      redisUrl: config.redisUrl,
    });
  }
  worker.app.listen({ hostname: config.hostname, port: config.port });
  logger.info(
    {
      event: "worker.started",
      mode: config.mode,
      node: config.workerId,
      port: config.port,
      version,
    },
    "Protocol read worker started"
  );
  let stopping: Promise<void> | undefined;
  const stop = () => {
    stopping ??= (async () => {
      worker.drain();
      closeHydrationReads?.();
      hydrationClient?.close();
      await ingestion?.close();
      storage?.disconnect();
      await worker.app.stop(true);
      logger.info(
        { event: "worker.stopped", node: config.workerId },
        "Protocol read worker stopped"
      );
      logger.flush();
      await telemetry.shutdown();
      process.removeListener("SIGTERM", shutdown);
      process.removeListener("SIGINT", shutdown);
    })();
    return stopping;
  };
  const shutdown = async () => {
    await stop();
    process.exit(0);
  };
  process.once("SIGTERM", shutdown);
  process.once("SIGINT", shutdown);
  return { app: worker.app, stop };
}
