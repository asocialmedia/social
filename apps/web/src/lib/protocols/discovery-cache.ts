import { createHash } from "node:crypto";

import { cacheRedis, redis } from "@asm/db";
import { abortable, discoveryPageSchema } from "@asm/protocols/discovery";
import type { DiscoveryContent, DiscoveryMode } from "@asm/protocols/discovery";

const RETENTION_SECONDS = 120;

export function discoveryCacheKey(
  mode: DiscoveryMode,
  locale: string,
  topics: string[],
  includeExplicit = false,
  content: DiscoveryContent = "all"
) {
  return `asm:web:bluesky:head:v14:${createHash("sha256")
    .update(JSON.stringify([mode, locale, topics, includeExplicit, content]))
    .digest("hex")}`;
}

export async function cachedDiscoveryHead(
  key: string,
  explicit = false,
  advisory = false
) {
  try {
    const saved = await abortable(
      cacheRedis.get(key),
      AbortSignal.timeout(150)
    );
    if (!saved) {
      return null;
    }
    const entry = JSON.parse(saved) as { at: number; page: unknown };
    const page = discoveryPageSchema.safeParse(entry.page);
    if (
      !page.success ||
      !Number.isFinite(entry.at) ||
      Date.now() - entry.at > RETENTION_SECONDS * 1000
    ) {
      return null;
    }
    const targets = [
      ...new Set(page.data.items.flatMap((post) => [post.id, post.author.id])),
    ];
    if (targets.length) {
      const fences = await abortable(
        Promise.all([
          redis.hmget("asm:protocols:{inventory:v2}:invalidated", ...targets),
          advisory
            ? redis.hmget(
                explicit
                  ? "asm:protocols:{inventory:advisory-adult:v1}:invalidated"
                  : "asm:protocols:{inventory:advisory:v1}:invalidated",
                ...targets
              )
            : [],
          explicit
            ? redis.hmget(
                "asm:protocols:{inventory:explicit:v2}:invalidated",
                ...targets
              )
            : [],
        ]),
        AbortSignal.timeout(100)
      );
      if (
        fences
          .flat()
          .some((value) => value !== null && Number(value) >= entry.at)
      ) {
        return null;
      }
    }
    return { at: entry.at, page: page.data };
  } catch {
    return null;
  }
}

export async function saveDiscoveryHead(
  key: string,
  page: unknown,
  at = Date.now(),
  options: { ttl?: number; saveEmpty?: boolean } = {}
) {
  const parsed = discoveryPageSchema.parse(page);
  if (parsed.items.length || options.saveEmpty) {
    await cacheRedis.set(
      key,
      JSON.stringify({ at, page: parsed }),
      "EX",
      Math.min(RETENTION_SECONDS, options.ttl ?? RETENTION_SECONDS)
    );
  }
}
