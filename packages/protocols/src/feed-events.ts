import { z } from "zod";

export const FEED_EVENTS_CHANNEL = "asm:feeds:changes:v1";
export const INVENTORY_EVENTS_CHANNEL = "asm:protocols:inventory:changes:v1";
export const DISCOVERY_WATCH_CHANNEL = "asm:protocols:discovery:watch:v1";
export const PROTOCOL_INVALIDATIONS_CHANNEL = "asm:protocols:invalidations";

export const feedChangeSchema = z.object({
  authorIds: z.array(z.string().max(2048)).max(1000).optional(),
  locale: z.string().max(8).optional(),
  mode: z.enum(["latest", "personalized", "trending"]).optional(),
  source: z.enum([
    "asm",
    "bluesky",
    "bluesky-following",
    "mastodon",
    "mastodon-following",
    "external-state",
    "world",
    "network",
    "connected",
  ]),
  revision: z.number().int().nonnegative().optional(),
  viewerId: z.string().max(128).optional(),
});
export type FeedChange = z.infer<typeof feedChangeSchema>;

export type FeedSubscription =
  | Exclude<FeedChange["source"], "connected">
  | "external"
  | "external-following";

export function externalSubscription(
  following: boolean,
  mixed: boolean,
  mastodonOnly: boolean
) {
  if (mastodonOnly) {
    return following ? "mastodon-following" : "mastodon";
  }
  if (mixed) {
    return following ? "external-following" : "external";
  }
  return following ? "bluesky-following" : "bluesky";
}

export function shouldReadFeed(
  change: FeedChange,
  source: FeedSubscription,
  mode?: string
): boolean {
  if (source === "external" || source === "external-following") {
    const following = source === "external-following";
    return (
      shouldReadFeed(
        change,
        following ? "bluesky-following" : "bluesky",
        mode
      ) ||
      shouldReadFeed(
        change,
        following ? "mastodon-following" : "mastodon",
        mode
      )
    );
  }
  if (change.source === "connected") {
    return true;
  }
  if (
    change.source !== source &&
    !(source === "bluesky" && change.source === "bluesky-following") &&
    !(source === "mastodon" && change.source === "mastodon-following")
  ) {
    return false;
  }
  return (
    !mode ||
    !change.mode ||
    change.mode === mode ||
    ((source === "bluesky" || source === "mastodon") &&
      mode === "personalized" &&
      change.mode === "latest")
  );
}

// The server sends a heartbeat every 20 seconds. A stalled transport can
// stay open after network changes even when no bytes reach the client.
export function createFeedWatchdog(reconnect: () => void, timeoutMs = 65_000) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return {
    reset() {
      clearTimeout(timer);
      timer = setTimeout(reconnect, timeoutMs);
    },
    clear() {
      clearTimeout(timer);
    },
  };
}

// A burst schedules one read; arrivals during that read schedule one follow-up.
export function createFeedReadScheduler(
  read: () => Promise<unknown>,
  delayMs: number | (() => number) = 1500,
  quietMs?: number
) {
  let stopped = false;
  let running = false;
  let dirty = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  // SSE heartbeats can be healthy while a source misses an inventory hint.
  // Reset after each read so normal traffic never adds a polling request.
  let quiet: ReturnType<typeof setTimeout> | undefined;
  const armQuietRead = () => {
    if (!stopped && quietMs) {
      quiet = setTimeout(schedule, quietMs);
    }
  };
  const schedule = () => {
    if (stopped) {
      return;
    }
    clearTimeout(quiet);
    dirty = true;
    if (running || timer) {
      return;
    }
    timer = setTimeout(
      async () => {
        timer = undefined;
        dirty = false;
        running = true;
        try {
          await read();
        } catch {
          // The consumer retains its content and owns retry/error presentation.
        } finally {
          running = false;
          if (dirty) {
            schedule();
          } else {
            armQuietRead();
          }
        }
      },
      typeof delayMs === "function" ? delayMs() : delayMs
    );
  };
  armQuietRead();
  return {
    schedule,
    stop: () => {
      stopped = true;
      clearTimeout(quiet);
      clearTimeout(timer);
    },
  };
}
