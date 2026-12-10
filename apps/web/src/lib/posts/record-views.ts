import { consumeRateLimit, recordQualifiedPostView } from "@asm/db";
import { createLogger } from "@asm/logger";

import { explicitContentEnabled } from "./explicit-content-enabled";

const logger = createLogger({ serviceName: "post-views" });

export async function recordPostViews(postIds: string[], userId: string) {
  const rateLimit = await consumeRateLimit({
    bucket: "views-batch",
    failClosed: true,
    identifier: userId,
    limit: 60,
    windowSeconds: 60,
  });
  if (!rateLimit.allowed) {
    return {
      allowed: false as const,
      retryAfter: rateLimit.retryAfterSeconds,
      unavailable: rateLimit.unavailable,
    };
  }

  const showExplicitContent = await explicitContentEnabled(userId);
  const counts = new Map<string, { viewCount: number }>();
  const outcomes: Record<string, string> = Object.create(null);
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
      outcomes[result.id] = result.outcome;
    }
  }
  logger.info(
    {
      outcomes: JSON.stringify(outcomes),
      unavailable: postIds.length - counts.size,
    },
    "post view batch processed"
  );
  return { allowed: true as const, counts };
}
