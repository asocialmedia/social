import { consumeRateLimitSliding } from "@asm/db";

const limits = {
  "world-open": 30,
  "world-thumbnail": 120,
  "world-action": 30,
  "world-eddie": 10,
  "world-feed": 60,
  "world-bookmarks": 60,
  "world-save": 30,
};
const local = new Map<string, { until: number; used: number }>();

function limited(seconds: number) {
  return Response.json(
    { error: "Please wait before trying again." },
    {
      status: 429,
      headers: { "Retry-After": String(seconds), "Cache-Control": "no-store" },
    }
  );
}

export async function worldLimit(
  bucket: keyof typeof limits,
  identifier: string
) {
  const limit = limits[bucket];
  const now = Date.now();
  const key = `${bucket}:${identifier}`;
  // Keep a bounded local ceiling when the shared limiter is unavailable.
  let window = local.get(key);
  if (!window || window.until <= now) {
    if (local.size >= 10_000) {
      const oldest = local.keys().next().value;
      if (oldest) {
        local.delete(oldest);
      }
    }
    window = { until: now + 60_000, used: 0 };
    local.set(key, window);
  }
  if (window.used >= limit) {
    return limited(Math.ceil((window.until - now) / 1000));
  }
  window.used += 1;
  const result = await consumeRateLimitSliding({
    bucket,
    identifier,
    limit,
    windowSeconds: 60,
  });
  if (!result.allowed) {
    return limited(result.retryAfterSeconds);
  }
  return null;
}
