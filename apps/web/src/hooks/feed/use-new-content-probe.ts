// oxlint-disable react/todo -- Polling releases its overlap guard after successful and failed reads.
"use client";

import {
  createFeedReadScheduler,
  feedHeadFreshMs,
  waitForReadRetry,
} from "@asm/protocols/discovery";
import type { DiscoveryMode } from "@asm/protocols/discovery";
import { useQueryClient } from "@tanstack/react-query";
import type { QueryKey } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";

import { useFeedEvents } from "./use-feed-events";

// Any feed item the hook can key on. PostData satisfies this.
export interface NewContentItem {
  id: string;
}

// Walks the freshly-fetched head page until it meets an item the viewer already
// has. The page is newest-first, so everything before the first known id is new.
// Pure and exported so the ordering contract is unit-testable.
export function findUnseenItems<T extends NewContentItem>(
  fresh: T[],
  knownIds: ReadonlySet<string>
): T[] {
  const unseen: T[] = [];
  for (const item of fresh) {
    if (knownIds.has(item.id)) {
      break;
    }
    unseen.push(item);
  }
  return unseen;
}

// The same question against a RANKED feed (personalized, trending), which is
// not sorted newest-first. There a post that arrives right now can land
// anywhere in the page, so both ordering assumptions above break: the leading
// run stops at the first already-known row and drops the brand-new post sitting
// below it. A ranked feed therefore answers with a plain set difference over
// the whole head page, which is also why it can never take the cheap top-row
// shortcut.
export function findUnseenRankedItems<T extends NewContentItem>(
  fresh: T[],
  knownIds: ReadonlySet<string>
): T[] {
  return fresh.filter((item) => !knownIds.has(item.id));
}

interface UseNewContentProbeOptions<T extends NewContentItem> {
  feedQueryKey?: QueryKey;
  eventSource?: "asm" | "bluesky" | "bluesky-following";
  eventMode?: DiscoveryMode;
  // Skip probing entirely (e.g. a deep-linked detail feed that is not the
  // active timeline).
  enabled?: boolean;
  // Fetches ONLY the first page. Keeping this separate from the feed's
  // useInfiniteQuery is what lets a cached list stay on screen untouched.
  fetchHead: (signal: AbortSignal, expired: boolean) => Promise<T[]>;
  readHeadUpdatedAt?: () => number | undefined;
  // Drops items that should never be surfaced as new (gusts only render video).
  filter?: (item: T) => boolean;
  intervalMs?: number;
  probeOnMount?: boolean;
  // How the feed orders its rows, and the whole reason the cheap "did anything
  // arrive?" shortcut is conditional. "newest-first" (the default) can answer
  // it from the head row alone; "ranked" cannot, so the whole page has to be
  // read. The caller's fetchHead decides which route it asks - this only
  // decides how the answer may be read.
  order?: "newest-first" | "ranked";
  // Clears the badge when the feed identity changes (tab switch, deep link).
  resetKey?: string | number;
  // The posts currently rendered. Changes to this array keep the baseline
  // aligned with what the viewer can actually see.
  visible: T[];
}

interface UseNewContentProbeResult<T> {
  clearNewItems: () => void;
  newItems: T[];
  probeNow: () => Promise<void>;
}

// Twitter-style new-content detection: probe the head in the background, then
// hold the unseen posts in local state so the visible feed and its scroll
// position never move until the caller reveals them, either on a badge click
// or when the reader returns to the top of the feed.
export function useNewContentProbe<T extends NewContentItem>({
  enabled = true,
  eventSource,
  eventMode,
  feedQueryKey,
  fetchHead,
  readHeadUpdatedAt,
  filter,
  intervalMs = 90_000,
  probeOnMount = true,
  order = "newest-first",
  resetKey,
  visible,
}: UseNewContentProbeOptions<T>): UseNewContentProbeResult<T> {
  // The badge carries the reset key it belongs to, so switching feeds hides the
  // stale badge during render instead of through a state-clearing effect.
  const [badge, setBadge] = useState<{
    items: T[];
    key: UseNewContentProbeOptions<T>["resetKey"];
  }>({ items: [], key: resetKey });
  const visibleIds = new Set(visible.map((item) => item.id));
  const newItems =
    badge.key === resetKey
      ? badge.items.filter(
          (item) => !visibleIds.has(item.id) && (!filter || filter(item))
        )
      : [];

  // Latest values live in refs so the polling interval keeps one stable
  // identity and is not torn down/recreated on every render.
  const client = useQueryClient();
  const queryKeyRef = useRef(feedQueryKey);
  const visibleRef = useRef(visible);
  const fetchHeadRef = useRef(fetchHead);
  const readHeadUpdatedAtRef = useRef(readHeadUpdatedAt);
  const filterRef = useRef(filter);
  const probeRef = useRef<() => Promise<void>>(() => Promise.resolve());
  const ranked = order === "ranked";
  const scheduleRef = useRef<() => void>(() => {
    // Wait until the enabled probe installs its scheduler.
  });
  useFeedEvents(enabled && Boolean(eventSource), (change) => {
    if (
      change.source === "connected" ||
      ((change.source === eventSource ||
        (eventSource === "bluesky" && change.source === "bluesky-following")) &&
        (!eventMode || !change.mode || change.mode === eventMode))
    ) {
      scheduleRef.current();
    }
  });

  useEffect(() => {
    visibleRef.current = visible;
  }, [visible]);

  useEffect(() => {
    queryKeyRef.current = feedQueryKey;
    fetchHeadRef.current = fetchHead;
    readHeadUpdatedAtRef.current = readHeadUpdatedAt;
    filterRef.current = filter;
  }, [feedQueryKey, fetchHead, filter, readHeadUpdatedAt]);

  useEffect(() => {
    if (!enabled) {
      return;
    }
    let active = true;
    let inFlight = false;
    let lastAutomaticProbeAt = Date.now();
    let lastEventProbeAt = 0;
    const controller = new AbortController();
    const headExpired = () => {
      const updatedAt = readHeadUpdatedAtRef.current?.();
      return (
        updatedAt !== undefined && Date.now() - updatedAt >= feedHeadFreshMs
      );
    };
    const probe = async () => {
      if (
        inFlight ||
        !active ||
        window.navigator?.onLine === false ||
        document.visibilityState === "hidden"
      ) {
        return;
      }
      // The infinite query owns the first read of an invalidated snapshot.
      // Its replacement head becomes the baseline for subsequent arrivals.
      const key = queryKeyRef.current;
      const state = key && client.getQueryState(key);
      if (state?.isInvalidated && state.status === "success") {
        return;
      }
      let fresh: T[];
      inFlight = true;
      try {
        fresh = await fetchHeadRef.current(controller.signal, headExpired());
      } catch {
        // Best-effort probe; keep the current feed on transient failures.
        return;
      } finally {
        inFlight = false;
      }
      if (!active) {
        return;
      }
      // The feed may have loaded or merged posts while this read was pending.
      const { current } = visibleRef;
      const { current: filterFn } = filterRef;
      const candidates = filterFn ? fresh.filter(filterFn) : fresh;
      if (!ranked) {
        // Chronological feeds: same head means nothing new arrived above what
        // is already rendered, even if the server reshuffled the body of the
        // page. A ranked feed skips this entirely - its top row can hold still
        // while a new post lands further down the page.
        const freshHead = candidates[0]?.id;
        if (!freshHead || freshHead === current[0]?.id) {
          return;
        }
      }
      const knownIds = new Set(current.map((item) => item.id));
      const unseen = ranked
        ? findUnseenRankedItems(candidates, knownIds)
        : findUnseenItems(candidates, knownIds);
      if (unseen.length > 0) {
        setBadge((previous) => {
          // Keep the newest receipt when a post appears in consecutive probes.
          const items = new Map(unseen.map((item) => [item.id, item]));
          if (previous.key === resetKey) {
            for (const item of previous.items) {
              if (!knownIds.has(item.id) && !items.has(item.id)) {
                items.set(item.id, item);
              }
            }
          }
          return { items: [...items.values()].slice(0, 20), key: resetKey };
        });
      }
    };

    // Probe immediately so returning to a cached tab surfaces an existing
    // backlog right away instead of waiting a full interval.
    if (probeOnMount) {
      void probe();
    }
    probeRef.current = probe;
    const automaticProbe = () => {
      if (
        document.visibilityState === "hidden" ||
        (!headExpired() && Date.now() - lastAutomaticProbeAt < intervalMs)
      ) {
        return Promise.resolve();
      }
      lastAutomaticProbeAt = Date.now();
      return probe();
    };
    const eventProbe = async () => {
      const eventInterval =
        ranked && eventSource === "bluesky" ? 45_000 : 10_000;
      const remaining = eventInterval - (Date.now() - lastEventProbeAt);
      if (remaining > 0) {
        await waitForReadRetry(remaining, controller.signal);
      }
      if (controller.signal.aborted) {
        return;
      }
      const key = queryKeyRef.current;
      if (key && client.getQueryState(key)?.fetchStatus === "fetching") {
        // Keep one coalesced arrival pending while a continuation owns the query.
        scheduler.schedule();
        return;
      }
      lastEventProbeAt = Date.now();
      await probe();
    };
    const scheduler = createFeedReadScheduler(eventProbe);
    scheduleRef.current = scheduler.schedule;
    const onVisible = () => {
      void automaticProbe();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", scheduler.schedule);
    window.addEventListener("network:learned", scheduler.schedule);
    const interval = window.setInterval(() => {
      void automaticProbe();
    }, intervalMs);
    return () => {
      active = false;
      scheduler.stop();
      scheduleRef.current = () => {
        // Ignore events after this probe stops.
      };
      controller.abort();
      probeRef.current = () => Promise.resolve();
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", scheduler.schedule);
      window.removeEventListener("network:learned", scheduler.schedule);
      window.clearInterval(interval);
    };
  }, [
    client,
    enabled,
    eventSource,
    intervalMs,
    probeOnMount,
    ranked,
    resetKey,
  ]);

  const clearNewItems = useCallback(() => {
    setBadge((previous) => ({ ...previous, items: [] }));
  }, []);

  const probeNow = useCallback(() => probeRef.current(), []);
  return { clearNewItems, newItems, probeNow };
}
