import { redis, trendingTopicsCache } from "@asm/db";
import { abortable } from "@asm/protocols/discovery";

// Both guest and personalized cache entries include this generation. An
// unavailable generation must never select a previously cached public page.
const key = "rec:platform-visibility:v1";

export async function platformVisibilityVersion() {
  try {
    return (
      (await abortable(redis.get(key), AbortSignal.timeout(250))) ?? "initial"
    );
  } catch {
    return crypto.randomUUID();
  }
}

export async function rotatePlatformVisibility() {
  await Promise.all([
    redis.set(key, crypto.randomUUID()),
    trendingTopicsCache.invalidate(),
    redis.del("trending:users:global:v2"),
  ]);
}
