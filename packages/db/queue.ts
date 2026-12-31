import { messageSearchIndexingEnabled } from "@asm/messages/search-contracts";
import { Queue } from "bullmq";
import type { JobsOptions } from "bullmq";

import { keys } from "./keys";
import { redis } from "./src/redis";

// High-frequency counters (post views, share stats) are buffered in Redis
// Streams and drained by the worker; those helpers live in src/redis.ts.
// BullMQ is used for the lower-frequency, individual work items: media
// lifecycle, inactive-user cleanup, and the maintenance sweep.

const { REDIS_URL } = keys;

function bullConnection() {
  return { maxRetriesPerRequest: null, url: REDIS_URL };
}

export interface MediaCleanupJobData {
  mediaId: string;
}
export interface PostDeletedJobData {
  postId: string;
  //Attachment ids captured BEFORE the post row is deleted. The Prisma client
  // removes attachment rows during post deletion (emulated referential
  // action), so a worker that queries by postId afterwards finds nothing.
  mediaIds?: string[];
  // Every storage object key referenced by the deleted post's attachments -
  // originals, quarantine leftovers, thumbnails, and all derivative variants
  // - also captured before deletion, since keys live on the (vanishing)
  //rows. The worker deletes these directly; row lookups remain only as a
  // legacy fallback for events queued before this field existed.
  objectKeys?: string[];
}

export type ContentEvent =
  | { type: "post-deleted"; postId: string }
  | {
      type: "notification-created";
      recipientId: string;
      // The created row, when the caller could capture it. The unread badge
      // only needs recipientId; push delivery needs the row, so jobs without
      // an id bump the counter and skip the fan-out.
      notificationId?: string;
    }
  | { type: "notification-deleted"; recipientId: string };

// Queues are created lazily and memoized so importing this module from the
// web app does not open Redis connections until something is actually
// enqueued.
const queueInstances = new Map<string, Queue>();

export async function closeQueueConnections(): Promise<void> {
  const queues = [...queueInstances.values()];
  queueInstances.clear();
  await Promise.all(queues.map((queue) => queue.close()));
}

export function getQueue(name: string): Queue {
  let queue = queueInstances.get(name);
  if (!queue) {
    const chatSweep =
      name === CHAT_LIFECYCLE_QUEUE || name === CHAT_EXPORT_QUEUE;
    // A producer can be started by a request before Redis is reachable. Bound
    // even its first INFO command instead of waiting for readiness forever.
    const notificationProducer = name === NOTIFICATIONS_QUEUE;
    queue = new Queue(name, {
      connection: notificationProducer
        ? {
            ...bullConnection(),
            commandTimeout: 3000,
            connectTimeout: 3000,
            maxRetriesPerRequest: 1,
            socketTimeout: 3000,
          }
        : bullConnection(),
      skipWaitingForReady: notificationProducer,
      // Limit removals per completion even when upgrading a queue with a large history.
      defaultJobOptions:
        chatSweep || name === MAINTENANCE_QUEUE
          ? {
              removeOnComplete: { age: chatSweep ? 3600 : 86_400, limit: 250 },
              removeOnFail: { age: 604_800, limit: 250 },
            }
          : undefined,
    });
    queueInstances.set(name, queue);
    if (notificationProducer) {
      const producer = queue;
      void producer.waitUntilReady().catch(async () => {
        // BullMQ memoizes a failed initial handshake. Allow a fresh attempt
        // after recovery without evicting a newer connection during shutdown.
        if (queueInstances.get(name) === producer) {
          queueInstances.delete(name);
          try {
            await producer.close();
          } catch {
            console.error("Failed to close unavailable notification producer");
          }
        }
      });
    }
  }
  return queue;
}

// The media pipeline is split across two queues so the media
// worker pools never race for each other's jobs: BullMQ hands any free
// worker the next available job with no name-based routing, so a shared
// queue let the ffmpeg-bound pool claim scan/cleanup jobs (and vice versa),
// failing them with "Unknown media job". Scan/cleanup/delete-cascade are
// I/O-bound (ClamAV, hashing, S3 deletes); process/analyze are CPU/ffmpeg
// bound and need the long lock duration.
export const MEDIA_SCAN_QUEUE = "media-scan";
export const MEDIA_PROCESS_QUEUE = "media-process";
export const MEDIA_ANALYZE_QUEUE = "media-analyze";
const CONTENT_EVENTS_QUEUE = "content-events";
export const NOTIFICATIONS_QUEUE = "notifications";
export const MESSAGE_SEARCH_LIVE_QUEUE = "message-search-live";
export const MESSAGE_SEARCH_BACKFILL_QUEUE = "message-search-backfill";
export const MESSAGE_SEARCH_COUNT_QUEUE = "message-search-count";
export const MESSAGE_UNREAD_COUNTER_QUEUE = "message-unread-counter";
export const MESSAGE_SEARCH_MAX_ATTEMPTS = 8;
export const CHAT_LIFECYCLE_QUEUE = "chat-lifecycle";
export const CHAT_EXPORT_QUEUE = "chat-exports";
const MAINTENANCE_QUEUE = "maintenance";

// The worker increments this when a notification is created, and the web app
// resets it when the user marks notifications as read. This removes the
// 60s polling lag on the bell badge.
const UNREAD_NOTIFICATION_PREFIX = "unread:notif:";

export const unreadNotificationCache = {
  async decrement(userId: string, amount = 1): Promise<number> {
    try {
      // Lua clamps the result at zero so deletes can never drive the badge
      // negative even if the notification was already marked read.
      const script = `
        local current = tonumber(redis.call('get', KEYS[1]) or '0')
        local next = math.max(0, current - tonumber(ARGV[1]))
        if next > 0 then
          redis.call('set', KEYS[1], next)
        else
          redis.call('del', KEYS[1])
        end
        return next
      `;
      return (await redis.eval(
        script,
        1,
        `${UNREAD_NOTIFICATION_PREFIX}${userId}`,
        amount
      )) as number;
    } catch (error) {
      console.error("Error decrementing unread count:", error);
      return 0;
    }
  },

  async get(userId: string): Promise<number | null> {
    try {
      const value = await redis.get(`${UNREAD_NOTIFICATION_PREFIX}${userId}`);
      return value === null ? null : Math.trunc(Number(value));
    } catch (error) {
      console.error("Error getting unread count:", error);
      return null;
    }
  },

  async increment(userId: string, amount = 1): Promise<number> {
    try {
      return await redis.incrby(
        `${UNREAD_NOTIFICATION_PREFIX}${userId}`,
        amount
      );
    } catch (error) {
      console.error("Error incrementing unread count:", error);
      return 0;
    }
  },

  async incrementOnce(
    userId: string,
    notificationId: string,
    amount = 1
  ): Promise<number> {
    try {
      const markerKey = `${UNREAD_NOTIFICATION_PREFIX}event:${notificationId}`;
      const script = `
        if redis.call('exists', KEYS[2]) == 1 then
          return tonumber(redis.call('get', KEYS[1]) or '0')
        end
        local next = redis.call('incrby', KEYS[1], tonumber(ARGV[1]))
        redis.call('set', KEYS[2], '1', 'EX', ARGV[2])
        return next
      `;
      return (await redis.eval(
        script,
        2,
        `${UNREAD_NOTIFICATION_PREFIX}${userId}`,
        markerKey,
        amount,
        60 * 60 * 24 * 30
      )) as number;
    } catch (error) {
      console.error("Error incrementing unread count once:", error);
      return 0;
    }
  },

  async reset(userId: string): Promise<void> {
    try {
      await redis.del(`${UNREAD_NOTIFICATION_PREFIX}${userId}`);
    } catch (error) {
      console.error("Error resetting unread count:", error);
    }
  },
};

// Unread messages counter, mirrored off the notification badge: incremented
// when a message is created, decremented when the user reads a conversation,
// and polled every 60s by the nav badge (plus an instant bump over the SSE
// stream). One counter per user across every conversation they are in.
//
// DMs only, historically, because a DM has exactly one peer. A den does not, so
// one send has to move up to DEN_LIMITS.membersMax - 1 counters at once. That is
// `incrementMany`, and the reason it is a pipeline rather than a loop is that a
// den's send path is a hot path: ninety-nine awaited round trips per message is
// the difference between a send and a stall.
const UNREAD_MESSAGE_PREFIX = "unread:messages:";

export const unreadMessageCache = {
  async decrement(userId: string, amount = 1): Promise<number> {
    try {
      const script = `
        local current = tonumber(redis.call('get', KEYS[1]) or '0')
        local next = math.max(0, current - tonumber(ARGV[1]))
        if next > 0 then
          redis.call('set', KEYS[1], next)
        else
          redis.call('del', KEYS[1])
        end
        return next
      `;
      return (await redis.eval(
        script,
        1,
        `${UNREAD_MESSAGE_PREFIX}${userId}`,
        amount
      )) as number;
    } catch (error) {
      console.error("Error decrementing unread message count:", error);
      return 0;
    }
  },

  async get(userId: string): Promise<number | null> {
    try {
      const value = await redis.get(`${UNREAD_MESSAGE_PREFIX}${userId}`);
      return value === null ? null : Math.trunc(Number(value));
    } catch (error) {
      console.error("Error getting unread message count:", error);
      return null;
    }
  },

  async increment(userId: string, amount = 1): Promise<number> {
    try {
      return await redis.incrby(`${UNREAD_MESSAGE_PREFIX}${userId}`, amount);
    } catch (error) {
      console.error("Error incrementing unread message count:", error);
      return 0;
    }
  },

  // One hit for each of `userIds`, in a single round trip. Deduplicated, because
  // two callers naming the same recipient twice must still only move their
  // badge once, and a den's roster is exactly the kind of list that can arrive
  // with a duplicate in it.
  //
  // The whole pipeline is one failure: a partial fan-out would leave some
  // members' badges short of the truth and others exact, and the read route
  // decrements by the real unread count, so a recipient that missed its
  // increment would drift permanently high rather than being reconciled by the
  // next seed. All-or-nothing is the honest failure here, and the caller treats
  // it as best-effort either way.
  async incrementMany(userIds: readonly string[]): Promise<void> {
    const recipients = [...new Set(userIds)];
    if (recipients.length === 0) {
      return;
    }
    try {
      const pipeline = redis.pipeline();
      for (const userId of recipients) {
        pipeline.incrby(`${UNREAD_MESSAGE_PREFIX}${userId}`, 1);
      }
      await pipeline.exec();
    } catch (error) {
      console.error("Error incrementing unread message counts:", error);
    }
  },

  async reset(userId: string): Promise<void> {
    try {
      await redis.del(`${UNREAD_MESSAGE_PREFIX}${userId}`);
    } catch (error) {
      console.error("Error resetting unread message count:", error);
    }
  },

  async resetMany(userIds: readonly string[]): Promise<void> {
    const recipients = [...new Set(userIds)];
    if (recipients.length === 0) {
      return;
    }
    try {
      const pipeline = redis.pipeline();
      for (const userId of recipients) {
        pipeline.del(`${UNREAD_MESSAGE_PREFIX}${userId}`);
      }
      await pipeline.exec();
    } catch (error) {
      console.error("Error resetting unread message counts:", error);
    }
  },
};

export async function enqueuePostDeleted(
  postId: string,
  attachments: { mediaIds?: string[]; objectKeys?: string[] } = {}
): Promise<void> {
  await getQueue(CONTENT_EVENTS_QUEUE).add("post-deleted", {
    ...attachments,
    postId,
  });
}

const NOTIFICATION_JOB_DEFAULTS: JobsOptions = {
  attempts: 5,
  backoff: { delay: 1000, type: "exponential" },
  removeOnComplete: 1000,
  removeOnFail: 5000,
};

function notificationJobOptions(notificationId: string): JobsOptions {
  return {
    ...NOTIFICATION_JOB_DEFAULTS,
    jobId: `notification-created-${notificationId}`,
  };
}

async function addNotificationJob(
  queue: Queue,
  name: string,
  jobId: string,
  data: Record<string, unknown>,
  options: JobsOptions
): Promise<void> {
  const existing = await queue.getJob(jobId);
  if (existing && (await existing.getState()) === "failed") {
    await existing.remove().catch(() => {
      // No action is required here.
    });
  }
  await queue.add(name, data, options);
}

export async function enqueueNotificationCreated(
  recipientId: string,
  notificationId?: string
): Promise<void> {
  const queue = getQueue(NOTIFICATIONS_QUEUE);
  const data = { notificationId, recipientId };
  if (!notificationId) {
    await queue.add("notification-created", data, NOTIFICATION_JOB_DEFAULTS);
    return;
  }
  await addNotificationJob(
    queue,
    "notification-created",
    `notification-created-${notificationId}`,
    data,
    notificationJobOptions(notificationId)
  );
}

export async function enqueueNotificationDeleted(
  recipientId: string
): Promise<void> {
  await getQueue(CONTENT_EVENTS_QUEUE).add("notification-deleted", {
    recipientId,
  });
}

export async function enqueueMessagePush(
  messageId: string,
  recipientId: string
): Promise<void> {
  const jobId = `message-push-${messageId}-${recipientId}`;
  await addNotificationJob(
    getQueue(NOTIFICATIONS_QUEUE),
    "message-push",
    jobId,
    { messageId, recipientId },
    { ...NOTIFICATION_JOB_DEFAULTS, jobId }
  );
}

// Checks whether a user has earned the shitposter badge. Deduplicated per user
// with a stable jobId so a burst of posts enqueues a single check. Completed
// jobs are removed immediately so the jobId frees up for the next burst; failed
// jobs are kept briefly for retry/observability.
export async function enqueueShitposterCheck(userId: string): Promise<void> {
  await getQueue(CONTENT_EVENTS_QUEUE).add(
    "shitposter-check",
    { userId },
    {
      jobId: `shitposter-check-${userId}`,
      removeOnComplete: true,
      removeOnFail: 1000,
    }
  );
}

export async function scheduleMediaCleanup(mediaId: string): Promise<void> {
  // Delayed with an idempotency key so re-submitting a post does not enqueue
  // a second cleanup for the same media row. If the media got attached to a
  // post before the delay elapses, the worker skips it.
  await getQueue(MEDIA_SCAN_QUEUE).add(
    "media-cleanup",
    { mediaId },
    {
      delay: 24 * 60 * 60 * 1000,
      jobId: `media-cleanup-${mediaId}`,
      removeOnComplete: 1000,
      removeOnFail: 5000,
    }
  );
}

export async function cancelMediaCleanup(mediaId: string): Promise<void> {
  await getQueue(MEDIA_SCAN_QUEUE).remove(`media-cleanup-${mediaId}`);
}

export async function schedulePublishedNotificationCleanup(
  notificationId: string
): Promise<void> {
  // Zeph's publish confirmation is scheduled for deletion 15 minutes after post creation.
  await getQueue(MAINTENANCE_QUEUE).add(
    "cleanup-published-notification",
    { notificationId },
    {
      delay: 15 * 60 * 1000,
      jobId: `cleanup-published-notif-${notificationId}`,
      removeOnComplete: 1000,
      removeOnFail: 5000,
    }
  );
}

// ── Media pipeline jobs ────────────────────────────────────────────────────
// Each stage enqueues the next on success; stable jobIds per (media, stage)
// make duplicate enqueues and worker-crash retries idempotent.

const MEDIA_JOB_DEFAULTS = {
  attempts: 3,
  backoff: { delay: 5000, type: "exponential" as const },
  removeOnComplete: 500,
  removeOnFail: 2000,
};

function mediaJobOptions(stage: string, mediaId: string) {
  return {
    ...MEDIA_JOB_DEFAULTS,
    jobId: `${stage}-${mediaId}`,
  };
}

// Deterministic jobIds keep enqueue/retry/idempotency sane, but BullMQ
// treats an add() with a jobId that still exists in Redis as a silent no-op
// - including jobs retained by removeOnComplete/removeOnFail. A completed
// or failed job with the same id would therefore swallow the re-enqueue and
// strand the row. Remove any dead job occupying the id before adding; live
// (waiting/active/delayed) jobs are left alone so this stays race-safe for
// concurrent producers.
async function addWithFreshId(
  queue: Queue,
  name: string,
  jobId: string,
  data: Record<string, unknown>,
  options: JobsOptions
): Promise<void> {
  const existing = await queue.getJob(jobId);
  if (existing) {
    const state = await existing.getState();
    if (state === "completed" || state === "failed") {
      await existing.remove().catch(() => {
        // empty
      });
    }
  }
  await queue.add(name, data, { ...options, jobId });
}

export async function enqueueMessageSearchOutbox(
  outboxId: string
): Promise<void> {
  if (
    !messageSearchIndexingEnabled(process.env.MESSAGE_SEARCH_INDEXING_ENABLED)
  ) {
    return;
  }
  await addWithFreshId(
    getQueue(MESSAGE_SEARCH_LIVE_QUEUE),
    "index-message-outbox",
    `dm-search-${outboxId}`,
    { outboxId },
    {
      attempts: MESSAGE_SEARCH_MAX_ATTEMPTS,
      backoff: { delay: 1000, jitter: 0.25, type: "exponential" },
      removeOnComplete: 1000,
      removeOnFail: 5000,
    }
  );
}

export async function enqueueMessageSearchBackfillOutbox(
  outboxId: string
): Promise<void> {
  if (
    !messageSearchIndexingEnabled(process.env.MESSAGE_SEARCH_INDEXING_ENABLED)
  ) {
    return;
  }
  await addWithFreshId(
    getQueue(MESSAGE_SEARCH_BACKFILL_QUEUE),
    "index-message-outbox",
    `dm-search-backfill-${outboxId}`,
    { outboxId },
    {
      attempts: MESSAGE_SEARCH_MAX_ATTEMPTS,
      backoff: { delay: 1000, jitter: 0.25, type: "exponential" },
      removeOnComplete: 1000,
      removeOnFail: 5000,
    }
  );
}

export async function enqueueMessageSearchBackfill(
  conversationId: string,
  cursorKey: string | null = "start"
): Promise<void> {
  if (
    !messageSearchIndexingEnabled(process.env.MESSAGE_SEARCH_INDEXING_ENABLED)
  ) {
    return;
  }
  await addWithFreshId(
    getQueue(MESSAGE_SEARCH_BACKFILL_QUEUE),
    "index-conversation-search-backfill",
    `dm-search-backfill-${conversationId}-${cursorKey}`,
    { conversationId },
    {
      attempts: MESSAGE_SEARCH_MAX_ATTEMPTS,
      backoff: { delay: 1000, jitter: 0.25, type: "exponential" },
      removeOnComplete: 1000,
      removeOnFail: 5000,
    }
  );
}

export async function enqueueMessageSearchCount(
  requestId: string
): Promise<void> {
  if (
    !messageSearchIndexingEnabled(process.env.MESSAGE_SEARCH_INDEXING_ENABLED)
  ) {
    return;
  }
  await addWithFreshId(
    getQueue(MESSAGE_SEARCH_COUNT_QUEUE),
    "count-conversation-search",
    `dm-search-count-${requestId}`,
    { requestId },
    {
      attempts: MESSAGE_SEARCH_MAX_ATTEMPTS,
      backoff: { delay: 1000, jitter: 0.25, type: "exponential" },
      priority: 20,
      removeOnComplete: 1000,
      removeOnFail: 5000,
    }
  );
}

export async function enqueueMessageUnreadCounter(
  conversationId: string,
  userId: string
): Promise<void> {
  await addWithFreshId(
    getQueue(MESSAGE_UNREAD_COUNTER_QUEUE),
    "reconcile-message-unread-counter",
    `dm-unread-${conversationId}-${userId}`,
    { conversationId, userId },
    {
      attempts: 8,
      backoff: { delay: 1000, jitter: 0.25, type: "exponential" },
      removeOnComplete: 1000,
      removeOnFail: 5000,
    }
  );
}

// All jobs in this queue need a nonzero priority. BullMQ drains unprioritized jobs first.
export function scanPriority(sizeBytes = 0) {
  if (sizeBytes > 64 * 1024 ** 2) {
    return 3;
  }
  if (sizeBytes > 8 * 1024 ** 2) {
    return 2;
  }
  return 1;
}

export async function enqueueMediaScan(
  mediaId: string,
  options?: { backfill?: boolean; sizeBytes?: number; jobIdSuffix?: string }
): Promise<void> {
  const queue = getQueue(MEDIA_SCAN_QUEUE);
  const jobId = options?.jobIdSuffix
    ? `scan-${mediaId}-${options.jobIdSuffix}`
    : `scan-${mediaId}`;
  await addWithFreshId(
    queue,
    "media-scan",
    jobId,
    { backfill: options?.backfill ?? false, mediaId },
    {
      ...mediaJobOptions(
        "scan",
        options?.jobIdSuffix ? `${mediaId}-${options.jobIdSuffix}` : mediaId
      ),
      priority: options?.backfill ? 10 : scanPriority(options?.sizeBytes),
    }
  );
}

export async function enqueueMediaProcess(
  mediaId: string,
  options?: { backfill?: boolean; jobIdSuffix?: string }
): Promise<void> {
  const queue = getQueue(MEDIA_PROCESS_QUEUE);
  // A custom jobId that still exists in Redis (retained completed/failed
  // jobs) would silently dedupe the add; addWithFreshId clears dead jobs
  // occupying the id. Re-trigger variants pass a suffix for extra safety.
  const jobId = options?.jobIdSuffix
    ? `process-${mediaId}-${options.jobIdSuffix}`
    : `process-${mediaId}`;
  await addWithFreshId(
    queue,
    "media-process",
    jobId,
    { mediaId },
    {
      ...mediaJobOptions(
        "process",
        options?.jobIdSuffix ? `${mediaId}-${options.jobIdSuffix}` : mediaId
      ),
      ...(options?.backfill ? { priority: 10 } : {}),
    }
  );
}

export async function enqueueMediaAnalyze(
  mediaId: string,
  options?: { semanticRefresh?: boolean }
): Promise<void> {
  const queue = getQueue(MEDIA_ANALYZE_QUEUE);
  const suffix = options?.semanticRefresh ? "semantic-refresh-v2" : undefined;
  const jobKey = suffix ? `${mediaId}-${suffix}` : mediaId;
  await addWithFreshId(
    queue,
    "media-analyze",
    `analyze-${jobKey}`,
    { mediaId, semanticRefresh: options?.semanticRefresh ?? false },
    {
      ...mediaJobOptions("analyze", jobKey),
      priority: options?.semanticRefresh ? 10 : 1,
    }
  );
}

export async function enqueuePostAnalyze(
  postId: string,
  options?: { backfill?: boolean; editCount?: number }
): Promise<void> {
  // An active job may already be classifying the previous text.
  const revision = options?.editCount ? `-edit-${options.editCount}` : "";
  await addWithFreshId(
    getQueue(MEDIA_ANALYZE_QUEUE),
    "post-analyze",
    `post-analyze-${postId}${revision}`,
    { backfill: options?.backfill ?? false, postId },
    {
      ...mediaJobOptions("analyze", postId),
      priority: options?.backfill ? 10 : 1,
    }
  );
}

export async function enqueueMediaDeleteCascade(
  mediaId: string
): Promise<void> {
  await getQueue(MEDIA_SCAN_QUEUE).add(
    "media-delete-cascade",
    { mediaId },
    { ...MEDIA_JOB_DEFAULTS, jobId: undefined, removeOnComplete: true }
  );
}

// Schedules the repeatable maintenance jobs (HN cache refresh every 15 min,
// the trending-score recompute + snapshot publish every 5 min, the weekly
// expired-token and username-alias sweeps, and the daily unverified-user sweep).
// Idempotent:
// re-running replaces the scheduler definition.
export async function registerMaintenanceSchedulers(): Promise<void> {
  await getQueue(CHAT_LIFECYCLE_QUEUE).upsertJobScheduler("chat-expiry-sweep", {
    every: 5000,
  });
  await getQueue(CHAT_EXPORT_QUEUE).upsertJobScheduler("chat-export-sweep", {
    every: 5000,
  });
  const queue = getQueue(MAINTENANCE_QUEUE);
  await queue.upsertJobScheduler("hn-refresh", { every: 15 * 60 * 1000 });
  await queue.upsertJobScheduler("expired-tokens", {
    every: 7 * 24 * 60 * 60 * 1000,
  });
  await queue.upsertJobScheduler("expired-username-aliases", {
    every: 60 * 60 * 1000,
  });
  await queue.upsertJobScheduler("account-deletions", { every: 60_000 });
  await queue.upsertJobScheduler("safety-expiry", { every: 60_000 });
  await queue.upsertJobScheduler("inactive-users", {
    every: 24 * 60 * 60 * 1000,
  });
  // Five minutes keeps snapshot staleness bounded (view deltas flush on their
  // own cadence, so longer intervals compound ranking lag).
  await queue.upsertJobScheduler("trending-scores", {
    every: 5 * 60 * 1000,
  });
  // Sweeps and deletes Zeph's publish confirmation notifications older than
  // 15 minutes in safe batches. Runs every 5 minutes to clear out historical
  // prod backlog and any missed delayed jobs under high traffic.
  await queue.upsertJobScheduler("cleanup-published-notifications", {
    every: 5 * 60 * 1000,
  });
  // Reconciles the two automated badges: the founding-era early badge (awards
  // anyone who has crossed the aura threshold before the deadline) and the
  // presence-based trending badge (grants to the live trending cohort and
  // releases anyone who dropped off). Five minutes keeps the trending badge
  // close to the card it mirrors; both sweeps are idempotent and cheap once
  // everyone eligible holds their badge.
  await queue.upsertJobScheduler("badge-sweep", {
    every: 5 * 60 * 1000,
  });
  // Converges historical credential-account shapes onto the canonical
  // (providerId="credential", accountId=userId) row sign-in actually reads.
  // Legacy writers stored the credential row keyed by email, so a password
  // reset could land on a row sign-in never saw - reset returned 200 but login
  // still 401'd. Idempotent (no-op once canonical), so the interval is just a
  // safety net that also heals rows created by older deployments.
  await queue.upsertJobScheduler("heal-credential-accounts", {
    every: 60 * 60 * 1000,
  });
}

export function createBullConnection() {
  return bullConnection();
}
