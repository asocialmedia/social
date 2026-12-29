import { createHash } from "node:crypto";

import { ProtocolError } from "@asm/protocols/contracts";
import {
  createFeedReadScheduler,
  discoveryContentSchema,
  discoveryLocaleSchema,
  discoveryModeSchema,
  discoveryTopicsSchema,
  FEED_EVENTS_CHANNEL,
} from "@asm/protocols/discovery";
import type { DiscoveryPage } from "@asm/protocols/discovery";
import { z } from "zod";

import { matchesInventoryWatch } from "./discovery-inventory";
import type { InventoryStore } from "./discovery-inventory-store";
import type { DiscoveryStore } from "./discovery-store";

export const discoveryWatchSchema = z.object({
  content: discoveryContentSchema.default("all"),
  explicit: z.boolean().default(false),
  locale: discoveryLocaleSchema,
  mode: discoveryModeSchema,
  topics: discoveryTopicsSchema,
});
type Watch = z.infer<typeof discoveryWatchSchema>;
function isPublicLatestPool(watch: Watch) {
  return (
    watch.locale === "all" &&
    watch.mode === "latest" &&
    !watch.explicit &&
    watch.content === "all" &&
    watch.topics.length === 0
  );
}

const watchRetentionMs = 7 * 24 * 60 * 60_000;
const activeWatchMs = 5 * 60_000;
const registryKey = "live:watch-registry:v2";
const savedWatchSchema = z
  .array(
    z.object({ expires: z.number().finite(), watch: discoveryWatchSchema })
  )
  .max(64);

// Public generators also change when previously unseen authors enter their rankings.
// Reconcile each active candidate pool once on the server, rather than per viewer.
export function createDiscoveryLive(options: {
  store: DiscoveryStore;
  inventory?: Pick<InventoryStore, "read">;
  read: (watch: Watch, refresh: boolean) => Promise<DiscoveryPage>;
  publish: (channel: string, message: string) => Promise<unknown>;
  now?: () => number;
}) {
  const watches = new Map<
    string,
    { watch: Watch; expires: number; due: number; failures: number }
  >();
  const now = options.now ?? Date.now;
  let running = false;
  let stopped = false;
  let restored = false;
  let nextRegistrySave = 0;
  const hasRecentViewer = (expires: number) =>
    expires > now() + watchRetentionMs - activeWatchMs;
  // Hydration workers announce committed IDs. Read only those rows, once for
  // all active viewers, so stale writes and deletes cannot generate arrivals.
  const pending = new Set<string>();
  const arrivals = createFeedReadScheduler(async () => {
    const ids = [...pending];
    pending.clear();
    if (stopped || !ids.length || !options.inventory) {
      return;
    }
    const active = [...watches.values()].filter((entry) =>
      hasRecentViewer(entry.expires)
    );
    if (!active.length) {
      return;
    }
    const posts = await options.inventory.read(ids);
    if (stopped) {
      return;
    }
    const changes = new Set<string>();
    const timestamp = now();
    for (const { watch } of active) {
      if (posts.some((post) => matchesInventoryWatch(post, watch, timestamp))) {
        changes.add(
          JSON.stringify({
            source: "bluesky",
            locale: watch.locale,
            mode: watch.mode,
          })
        );
      }
    }
    await Promise.all(
      [...changes].map((message) =>
        options.publish(FEED_EVENTS_CHANNEL, message)
      )
    );
  });
  const batchSchema = z
    .array(z.string().startsWith("at://").max(2048))
    .min(1)
    .max(25);
  return {
    inventoryChanged: (raw: unknown) => {
      if (stopped) {
        return;
      }
      const batch = batchSchema.safeParse(raw);
      if (!batch.success) {
        return;
      }
      for (const id of batch.data) {
        if (pending.size >= 250) {
          break;
        }
        pending.add(id);
      }
      arrivals.schedule();
    },
    invalidate: () => {
      for (const entry of watches.values()) {
        if (
          !entry.failures &&
          !isPublicLatestPool(entry.watch) &&
          hasRecentViewer(entry.expires)
        ) {
          entry.due = Math.min(entry.due, now() + 2000);
        }
      }
    },
    stop: () => {
      stopped = true;
      arrivals.stop();
      pending.clear();
      watches.clear();
    },
    tick: async () => {
      if (running || stopped) {
        return;
      }
      running = true;
      try {
        if (!restored) {
          restored = true;
          try {
            const raw = await options.store.get(registryKey);
            const saved = savedWatchSchema.safeParse(
              raw ? JSON.parse(raw) : []
            );
            if (saved.success) {
              for (const entry of saved.data) {
                const id = createHash("sha256")
                  .update(JSON.stringify(entry.watch))
                  .digest("hex");
                if (
                  entry.expires > now() &&
                  !watches.has(id) &&
                  watches.size < 64
                ) {
                  watches.set(id, { ...entry, due: 0, failures: 0 });
                }
              }
            }
          } catch {
            // Live viewers can rebuild the bounded registry after a storage outage.
          }
        }
        if (now() >= nextRegistrySave) {
          nextRegistrySave = now() + 10_000;
          await options.store.set(
            registryKey,
            JSON.stringify(
              [...watches.values()]
                .filter((entry) => entry.expires > now())
                .map(({ watch, expires }) => ({ expires, watch }))
            ),
            watchRetentionMs
          );
        }
        // Limit upstream concurrency; a second tick continues the remaining pools.
        const timestamp = now();
        const waiting = [...watches.entries()]
          .filter(
            ([, entry]) => entry.expires > timestamp && entry.due <= timestamp
          )
          .toSorted(([, first], [, second]) => first.due - second.due);
        // Reserve one slot for a live reader. The oldest due scope always
        // gets the other slot, including restored and background watches.
        const active = waiting.find(
          ([, entry]) =>
            entry.watch.content === "all" && hasRecentViewer(entry.expires)
        );
        const due = waiting.slice(0, 2);
        if (active && !due.includes(active)) {
          due[1] = active;
        }
        await Promise.all(
          due.map(async ([id, entry]) => {
            const shared = isPublicLatestPool(entry.watch);
            const foreground = !shared && hasRecentViewer(entry.expires);
            const activeInterval =
              entry.watch.content === "all" ? 12_000 : 20_000;
            const interval = foreground ? activeInterval : 60_000;
            entry.due = now() + interval;
            const key = `live:v1:${id}`;
            const owner = crypto.randomUUID();
            if (!(await options.store.acquire(key, owner))) {
              return;
            }
            try {
              const previous = await options.store.get(key);
              const saved = previous
                ? (JSON.parse(previous) as { at: number; fingerprint: string })
                : null;
              if (saved && now() - saved.at < 5000) {
                return;
              }
              const page = await options.read(entry.watch, Boolean(saved));
              const fingerprint = createHash("sha256")
                .update(
                  JSON.stringify(
                    page.items.map((post) => [post.id, post.revision])
                  )
                )
                .digest("hex");
              // Partial pages with eligible rows can still be useful. A single
              // unavailable source must not back off a healthy feed for minutes.
              entry.failures =
                page.partial && !page.items.length ? entry.failures + 1 : 0;
              entry.due =
                now() + Math.min(120_000, interval * 2 ** entry.failures);
              await options.store.set(
                key,
                JSON.stringify({ at: now(), fingerprint }),
                90_000,
                { key, owner }
              );
              if (saved?.fingerprint !== fingerprint) {
                await options.publish(
                  FEED_EVENTS_CHANNEL,
                  JSON.stringify({
                    locale: entry.watch.locale,
                    mode: entry.watch.mode,
                    source: "bluesky",
                  })
                );
              }
            } catch (error) {
              entry.failures += 1;
              const retryAfter =
                error instanceof ProtocolError
                  ? error.retryAfterSeconds
                  : undefined;
              entry.due =
                now() +
                Math.max(
                  Math.min(120_000, interval * 2 ** entry.failures),
                  (retryAfter ?? 0) * 1000
                );
            } finally {
              await options.store.release(key, owner);
            }
          })
        );
      } finally {
        running = false;
      }
    },
    watch: (raw: unknown) => {
      const renewal = z
        .object({
          explicit: z.boolean().default(false),
          locale: discoveryLocaleSchema,
          renew: z.literal(true),
          topics: discoveryTopicsSchema,
        })
        .safeParse(raw);
      if (renewal.success) {
        for (const entry of watches.values()) {
          if (
            entry.watch.locale === renewal.data.locale &&
            entry.watch.explicit === renewal.data.explicit &&
            (entry.watch.mode !== "personalized" ||
              JSON.stringify(entry.watch.topics) ===
                JSON.stringify(renewal.data.topics))
          ) {
            entry.expires = now() + watchRetentionMs;
          }
        }
        return;
      }
      const parsed = discoveryWatchSchema.safeParse(raw);
      if (!parsed.success || stopped) {
        return;
      }
      const key = createHash("sha256")
        .update(JSON.stringify(parsed.data))
        .digest("hex");
      for (const [id, entry] of watches) {
        if (entry.expires < now()) {
          watches.delete(id);
        }
      }
      if (!watches.has(key) && watches.size >= 64) {
        const [oldest] = [...watches.entries()].toSorted(
          (a, b) => a[1].expires - b[1].expires
        );
        if (oldest) {
          watches.delete(oldest[0]);
        }
      }
      const previous = watches.get(key);
      if (previous) {
        previous.expires = now() + watchRetentionMs;
      } else {
        watches.set(key, {
          due: 0,
          expires: now() + watchRetentionMs,
          failures: 0,
          watch: parsed.data,
        });
      }
    },
  };
}
