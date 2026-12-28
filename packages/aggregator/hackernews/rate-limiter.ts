import { redis } from "@asm/db";
import { consumeSourceBudget } from "@asm/protocols/discovery";

export async function checkRateLimit(
  identifier: string,
  scope: "viewer" | "upstream" = "viewer"
): Promise<boolean> {
  // Use a new namespace because the old limiter used a sorted set.
  const retryAfter = await consumeSourceBudget(
    redis,
    `ratelimit:hn:v2:${scope}:${identifier}`,
    scope === "upstream" && identifier === "items"
      ? { burst: 120, limit: 600 }
      : { burst: 30, limit: 30 }
  );
  return retryAfter === 0;
}
