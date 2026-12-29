import { createLogger, getTelemetryApi } from "@asm/logger";
import type IoRedis from "ioredis";

import { InMemoryRateLimitStore } from "./index";
import type { AsyncRateLimitStore, RateLimitHit } from "./index";

const logger = createLogger({ serviceName: "auth-security" });
export const REDIS_RATE_LIMIT_TIMEOUT_MS = 250;

// Sustained Redis latency can produce one error log per layered check per
// request. Timeout occurrences are counted for alerting while the log line
// itself is throttled to at most one per minute.
const REDIS_TIMEOUT_LOG_THROTTLE_MS = 60_000;
let lastTimeoutLogAt = 0;

let rateLimitTimeoutCounter: ReturnType<
  ReturnType<typeof getTelemetryApi>["meter"]["createCounter"]
> | null = null;

function recordFallback(scope: string, error: unknown): void {
  const reason =
    error instanceof Error &&
    error.message === "Redis rate-limit check timed out"
      ? "timeout"
      : "unavailable";
  try {
    if (!rateLimitTimeoutCounter) {
      rateLimitTimeoutCounter = getTelemetryApi().meter.createCounter(
        "auth.redis_ratelimit_timeout_total",
        {
          description:
            "Redis rate-limit checks backed by the local window during an outage",
        }
      );
    }
    rateLimitTimeoutCounter.add(1, { scope, reason });
  } catch {
    // Telemetry must never break the local limiter.
  }
  const now = Date.now();
  if (now - lastTimeoutLogAt < REDIS_TIMEOUT_LOG_THROTTLE_MS) {
    return;
  }
  lastTimeoutLogAt = now;
  logger.warn(
    {
      event: "auth.limiter.fallback",
      scope,
      reason,
      deadlineMs: REDIS_RATE_LIMIT_TIMEOUT_MS,
    },
    "Redis rate-limit check unavailable, enforcing the local window"
  );
}

function withRateLimitTimeout<T>(operation: Promise<T>): Promise<T> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  // eslint-disable-next-line promise/avoid-new -- Promise.race needs a rejecting timeout branch
  const deadline = new Promise<never>((_resolve, reject) => {
    timeout = setTimeout(
      () => reject(new Error("Redis rate-limit check timed out")),
      REDIS_RATE_LIMIT_TIMEOUT_MS
    );
  });
  return Promise.race([operation, deadline]).finally(() => {
    if (timeout) {
      clearTimeout(timeout);
    }
  });
}

// Redis-backed rate-limit counter for the auth service's security layer.
//
// The in-memory store resets whenever the container restarts or a deploy
// rolls the binary, which hands every attacker a fresh budget at the worst
// possible moment. This store keeps the layered per-IP windows (burst,
// strict, anon/auth) in Redis so budgets survive restarts and are shared by
// every replica.
//
// Mirror the highest observed count in the same fixed window. If a command times
// out it might still execute, so never replay increments during recovery.
export function createRedisRateLimitStore(
  getClient: () => IoRedis
): AsyncRateLimitStore {
  const local = new InMemoryRateLimitStore();
  return {
    async inspect(key, windowMs, max, now) {
      const bucket = Math.floor(now / windowMs);
      try {
        const value = await withRateLimitTimeout(
          getClient().get(`authsec:${key}:${bucket}`)
        );
        local.observe(key, Number(value), (bucket + 1) * windowMs, now);
        if (Number(value) >= max) {
          return {
            hit: true,
            retryAfterSeconds: Math.ceil((windowMs - (now % windowMs)) / 1000),
          };
        }
      } catch (error) {
        recordFallback("credential-failure", error);
      }
      return local.inspect(key, windowMs, max, now);
    },
    async hit(
      key: string,
      windowMs: number,
      max: number,
      now: number
    ): Promise<RateLimitHit> {
      const windowSeconds = Math.max(1, Math.ceil(windowMs / 1000));
      const bucket = Math.floor(now / windowMs);
      // Bucket id is embedded in the key so counters from an expired window
      // never leak into the next one and no reset bookkeeping is needed.
      const shadow = local.hit(key, windowMs - (now % windowMs), max, now);
      const redisKey = `authsec:${key}:${bucket}`;
      try {
        const pipeline = getClient().pipeline();
        pipeline.incr(redisKey);
        pipeline.expire(redisKey, windowSeconds + 1);
        // Authentication must not inherit the Redis client's connection and
        // retry budget. The local window stays active during an outage.
        const results = await withRateLimitTimeout(pipeline.exec());
        const count = Number(results?.[0]?.[1]);
        if (
          !results ||
          results[0]?.[0] ||
          results[1]?.[0] ||
          results[1]?.[1] !== 1 ||
          !Number.isSafeInteger(count) ||
          count < 1
        ) {
          throw new Error("Invalid Redis rate-limit result");
        }
        local.observe(key, count, (bucket + 1) * windowMs, now);
        if (count <= max) {
          return shadow;
        }
        return {
          hit: true,
          retryAfterSeconds: Math.max(
            1,
            windowSeconds - Math.floor((now % windowMs) / 1000)
          ),
        };
      } catch (error) {
        // The key embeds the client IP (e.g. "anon:1.2.3.4"), so never log it
        // raw. Log only the limiter scope (the leading segment) to preserve
        // error context without leaking caller identity.
        const scope = key.split(":")[0] ?? "rate-limit";
        recordFallback(scope, error);
        return shadow;
      }
    },
  };
}
