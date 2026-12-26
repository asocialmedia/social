import {
  EXTERNAL_MEDIA_SAFETY_QUEUE,
  filterExternalMediaSafety,
  getQueue,
  redis,
} from "@asm/db";
import {
  blueskyMediaIsExplicit,
  externalPostSchema,
} from "@asm/protocols/discovery";

import { mediaLogger } from "../../observability/log";
import { observeInventory } from "./promotion-analysis";

const WARMUP_MAX_WAITING = 120;
const WARMUP_MAX_AGE_MS = 60_000;
const WARMUP_BATCH_LIMIT = 40;

// Leave safety queue headroom below the feed-authority threshold (400 / 120s)
// so background inventory warming never starves live viewer assessments.
export function warmupAdmissionLimit(
  waiting: number,
  oldestTimestamp: number | undefined,
  now = Date.now()
): number {
  if (waiting >= WARMUP_MAX_WAITING) {
    return 0;
  }
  if (
    oldestTimestamp !== undefined &&
    now - oldestTimestamp >= WARMUP_MAX_AGE_MS
  ) {
    return 0;
  }
  return Math.min(WARMUP_BATCH_LIMIT, WARMUP_MAX_WAITING - waiting);
}

// Assess verified inventory before a viewer consumes it; raw stream events never enter this pool.
export async function warmExternalMediaSafety() {
  const queue = getQueue(EXTERNAL_MEDIA_SAFETY_QUEUE);
  const [waiting, oldestJobs] = await Promise.all([
    queue.getWaitingCount(),
    queue.getJobs(["wait", "prioritized"], 0, 1, true),
  ]);
  const limit = warmupAdmissionLimit(waiting, oldestJobs[0]?.timestamp);
  if (limit <= 0) {
    return;
  }
  const scope = "asm:protocols:{inventory:v2}";
  const ids = await redis.zrevrangebyscore(
    `${scope}:time`,
    "+inf",
    Date.now() - 120_000,
    "LIMIT",
    0,
    200
  );
  if (!ids.length) {
    return;
  }
  const snapshots = await redis.hmget(`${scope}:posts`, ...ids);
  const posts = snapshots.flatMap((raw) => {
    try {
      const parsed = externalPostSchema.safeParse(raw ? JSON.parse(raw) : null);
      return parsed.success ? [parsed.data] : [];
    } catch {
      return [];
    }
  });
  const prioritized = posts
    .filter((post) => !blueskyMediaIsExplicit(post))
    .toSorted(
      (first, second) =>
        Number(second.media.some((media) => media.type === "video")) -
        Number(first.media.some((media) => media.type === "video"))
    );
  await filterExternalMediaSafety(prioritized, { enqueueLimit: limit });
  void observeInventory(prioritized).catch(() =>
    mediaLogger.warn(
      { source: "bluesky" },
      "Promotion inventory observation skipped"
    )
  );
}
