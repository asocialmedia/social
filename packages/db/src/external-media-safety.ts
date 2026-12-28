import { createHash, randomUUID } from "node:crypto";

import type { ExternalPost } from "@asm/protocols/contracts";
import { abortable, isPromotionCommentary } from "@asm/protocols/discovery";

import { getQueue } from "../queue";
import { redis, cacheRedis } from "./redis";

export const EXTERNAL_MEDIA_SAFETY_QUEUE = "external-media-safety";
export const EXTERNAL_MEDIA_SAFETY_VERSION = "v2";

export async function releaseExternalMediaSafetyClaim(input: {
  key: string;
  queuedAt: number;
  owner?: string;
}) {
  const claim = `${input.key}:queued`;
  if (!input.owner) {
    // Legacy jobs cannot prove ownership; their short-lived claims expire naturally.
    return;
  }
  await redis.eval(
    "if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end redis.call('DEL', KEYS[1]) local n = tonumber(redis.call('GET', KEYS[2]) or '0') if n > 0 then redis.call('DECR', KEYS[2]) end return 1",
    2,
    claim,
    `external:media-safety:admission:${Math.floor(input.queuedAt / 900_000)}`,
    input.owner
  );
}

export function externalMediaSafetyInput(post: ExternalPost) {
  const visited = new Set<ExternalPost>();
  const images: string[] = [];
  const text: string[] = [];
  let current: ExternalPost | undefined = post;
  while (current && !visited.has(current) && visited.size < 4) {
    visited.add(current);
    text.push(current.text, current.author.description ?? "");
    images.push(
      ...current.media.map((media) => media.thumbnailUrl ?? media.url),
      ...(current.externalLink?.thumbnailUrl
        ? [current.externalLink.thumbnailUrl]
        : [])
    );
    current = current.quote;
  }
  return mediaSafetyInput([...new Set(images)], text.join("\n").slice(0, 8000));
}

export function mediaSafetyInput(images: string[], text: string) {
  const input = { images, text };
  // The digest doubles as the queue job ID, so version it too.
  return {
    ...input,
    key: `external:media-safety:${EXTERNAL_MEDIA_SAFETY_VERSION}:${createHash("sha256").update(EXTERNAL_MEDIA_SAFETY_VERSION).update(JSON.stringify(input)).digest("hex")}`,
  };
}

// Unknown or failed assessments never become safe through a cache miss or provider outage.
// At two checks per second, 120 waiting jobs represent about a minute of work.
// Keep headroom below discovery's 120-second cutoff even for non-feed callers.
const MAX_WAITING = 120;
const DEFAULT_ADMISSION_BATCH = 12;

export async function filterExternalMediaSafety(
  posts: ExternalPost[],
  options: {
    enqueue?: boolean;
    enqueueLimit?: number;
    feed?: boolean;
    includeExplicit?: boolean;
  } = {}
): Promise<ExternalPost[]> {
  const inputs = posts.map(externalMediaSafetyInput);
  const verdicts = await externalMediaVerdicts(inputs, options);
  return posts.filter((_, index) => {
    const input = inputs[index];
    if (!input.images.length) {
      return true;
    }
    const verdict = verdicts.get(input.key);
    if (posts[index]?.source === "mastodon") {
      return verdict === "safe";
    }
    if (verdict === "safe-promotion") {
      const post = posts[index];
      return (
        !options.feed ||
        isPromotionCommentary(post.text) ||
        Boolean(post.quote && post.text.trim())
      );
    }
    return options.includeExplicit === true || verdict === "safe";
  });
}

export async function externalMediaVerdicts(
  inputs: ReturnType<typeof mediaSafetyInput>[],
  options: {
    enqueue?: boolean;
    enqueueLimit?: number;
    includeExplicit?: boolean;
  } = {}
) {
  const visual = inputs.filter((input) => input.images.length > 0);
  if (!visual.length) {
    return new Map<string, string | null>();
  }
  const verdicts = new Map<string, string | null>();
  try {
    const keys = [...new Set(visual.map((input) => input.key))];
    const values = await abortable(
      cacheRedis.mget(...keys),
      AbortSignal.timeout(250)
    );
    for (const [index, key] of keys.entries()) {
      verdicts.set(key, values[index]);
    }
    const seenPending = new Set<string>();
    const pending = visual.filter((input) => {
      if (
        input.images.length > 20 ||
        verdicts.get(input.key) ||
        seenPending.has(input.key)
      ) {
        return false;
      }
      if (
        options.includeExplicit &&
        !input.images[0]?.startsWith("/api/protocols/mastodon/attachment?")
      ) {
        return false;
      }
      seenPending.add(input.key);
      return true;
    });
    const enqueueLimit =
      options.enqueueLimit === undefined
        ? DEFAULT_ADMISSION_BATCH
        : Math.max(0, Math.floor(options.enqueueLimit));
    if (pending.length && options.enqueue !== false && enqueueLimit > 0) {
      const queue = getQueue(EXTERNAL_MEDIA_SAFETY_QUEUE);
      const waiting = await abortable(
        queue.getWaitingCount(),
        AbortSignal.timeout(250)
      );
      if (waiting < MAX_WAITING) {
        const claims = await abortable(
          redis.mget(...pending.map((input) => `${input.key}:queued`)),
          AbortSignal.timeout(250)
        );
        const candidates = pending.filter((_, index) => !claims[index]);
        const batchLimit = Math.min(
          Math.max(0, MAX_WAITING - waiting),
          enqueueLimit
        );
        const admission = AbortSignal.timeout(250);
        await abortable(
          Promise.all(
            candidates.slice(0, batchLimit).map(async (input) => {
              const claimKey = `${input.key}:queued`;
              const owner = randomUUID();
              const queuedAt = Date.now();
              const release = () =>
                releaseExternalMediaSafetyClaim({
                  key: input.key,
                  owner,
                  queuedAt,
                });
              try {
                const claimed = await redis.eval(
                  `if redis.call('EXISTS', KEYS[1]) == 1 then return 0 end local n = tonumber(redis.call('GET', KEYS[2]) or '0') if n >= ${MAX_WAITING} then return 0 end redis.call('SET', KEYS[1], ARGV[1], 'EX', 900) redis.call('INCR', KEYS[2]) redis.call('EXPIRE', KEYS[2], 900) return 1`,
                  2,
                  claimKey,
                  `external:media-safety:admission:${Math.floor(queuedAt / 900_000)}`,
                  owner
                );
                if (Number(claimed) !== 1) {
                  return;
                }
                admission.throwIfAborted();
                await queue.add(
                  "assess",
                  { ...input, owner, queuedAt },
                  {
                    attempts: 2,
                    backoff: { delay: 30_000, type: "exponential" },
                    jobId: input.key.split(":").at(-1),
                    removeOnComplete: true,
                    removeOnFail: true,
                  }
                );
              } catch {
                await release();
              }
            })
          ),
          admission
        );
      }
    }
  } catch {
    // Text remains available while Redis or the safety queue recovers.
  }
  return verdicts;
}
