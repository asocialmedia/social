import { consumeRateLimit, recordQualifiedPostView } from "@asm/db";
import { createLogger } from "@asm/logger";
import { metrics } from "@opentelemetry/api";

import { explicitContentEnabled } from "./explicit-content-enabled";

const logger = createLogger({ serviceName: "post-views" });

const meter = metrics.getMeter("asm-web");
const observations = meter.createCounter("asm.post.views.observations");
const increments = meter.createCounter("asm.post.views.increments");
const duration = meter.createHistogram("asm.post.views.duration", {
  unit: "s",
});

export async function recordPostViews(
  postIds: string[],
  userId: string,
  client: "native" | "web" | "legacy" = "legacy"
) {
  const started = Date.now();
  const rateLimit = await consumeRateLimit({
    bucket: "views-batch",
    failClosed: true,
    identifier: userId,
    limit: 60,
    windowSeconds: 60,
  });
  if (!rateLimit.allowed) {
    logger.warn(
      {
        event: "post.views.deferred",
        batchSize: postIds.length,
        reason: rateLimit.unavailable ? "limiter_unavailable" : "rate_limit",
        retryAfter: rateLimit.retryAfterSeconds,
      },
      "Post view batch deferred"
    );
    return {
      allowed: false as const,
      retryAfter: rateLimit.retryAfterSeconds,
      unavailable: rateLimit.unavailable,
    };
  }

  const showExplicitContent = await explicitContentEnabled(userId);
  const counts = new Map<string, { viewCount: number }>();
  let incremented = 0;
  const outcomes = {
    qualified: 0,
    "display-only": 0,
    self: 0,
    duplicate: 0,
    unavailable: 0,
  };
  for (let offset = 0; offset < postIds.length; offset += 5) {
    // oxlint-disable-next-line no-await-in-loop -- bound database concurrency for a large scrolling batch.
    const results = await Promise.all(
      postIds.slice(offset, offset + 5).map(async (id) => {
        const result = await recordQualifiedPostView(
          id,
          userId,
          undefined,
          showExplicitContent
        );
        return { ...result, id };
      })
    );
    for (const result of results) {
      if (result.outcome !== "unavailable") {
        counts.set(result.id, { viewCount: result.viewCount });
      }
      if ("incremented" in result && result.incremented) {
        incremented += 1;
      }
      outcomes[result.outcome] += 1;
    }
  }
  for (const [outcome, count] of Object.entries(outcomes)) {
    if (count) {
      observations.add(count, { client, outcome });
    }
  }
  increments.add(incremented, { client });
  duration.record((Date.now() - started) / 1000, { client });
  logger.info(
    {
      event: "post.views.batch",
      client,
      batchSize: postIds.length,
      incremented,
      durationMs: Date.now() - started,
      qualified: outcomes.qualified,
      displayOnly: outcomes["display-only"],
      self: outcomes.self,
      duplicate: outcomes.duplicate,
      unavailable: outcomes.unavailable,
    },
    "post view batch processed"
  );
  return { allowed: true as const, counts };
}
