// HackerNews feed state for one sort tab, backed by the per-sort hnCache:
// a warm tab renders its cached rows with no network, only a stale or missing
// entry fetches, and pull-refresh or pagination reloads it. Mirrors the shape
// of use-feed (features/feed/state/use-feed.ts) without React Query.
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { authClient } from "@/features/auth/lib/auth-client";
import { logWarn } from "@/lib/lifecycle/telemetry";
import { getApiBaseUrl } from "@/lib/network/api-env";

import {
  fetchHnBookmarkStates,
  fetchHnPage,
  setHnBookmark,
} from "../lib/hackernews-api";
import type { HnSort, HnStory } from "../lib/hackernews-api";
import { hnCache, hnCacheKey } from "../lib/hn-cache";
import type { HnFeedEntry } from "../lib/hn-cache";
import { hydrateHnCache } from "../lib/hn-cache-native";
import { createLoadTicket } from "../lib/load-ticket";

interface UseHnFeedOptions {
  active: boolean;
  enabled: boolean;
  search: string;
  sort: HnSort;
  userId: string | undefined;
}

export interface UseHnFeed {
  bookmarks: Record<number, boolean>;
  error: string | null;
  fetchNext: () => void;
  hasMore: boolean;
  now: number;
  rateLimited: boolean;
  refresh: () => void;
  retry: () => void;
  status: HnFeedEntry["status"];
  stories: HnStory[];
  toggleBookmark: (story: HnStory) => Promise<boolean>;
}

export function useHnFeed({
  active,
  enabled,
  search,
  sort,
  userId,
}: UseHnFeedOptions): UseHnFeed {
  const apiBase = getApiBaseUrl();
  const cacheKey = hnCacheKey(apiBase, userId, sort, search);
  const entry = useSyncExternalStore(hnCache.subscribe, () =>
    hnCache.read(cacheKey)
  );
  // The relative-time clock: stamped once and refreshed only when a load
  // settles, so a scroll tick never re-renders the rows with a new reading.
  const [now, setNow] = useState(() => Date.now());
  // The active tab owns the network; neighbours keep their cached rows but do
  // not refetch or paginate until they are shown.
  const activeRef = useRef(active);
  useEffect(() => {
    activeRef.current = active;
  }, [active]);
  // A preloaded neighbour keeps its rows but not a fresh clock, so re-stamp the
  // relative times the moment the tab is shown.
  useEffect(() => {
    if (active) {
      // oxlint-disable-next-line react/set-state-in-effect -- re-stamp the relative-time clock on show
      setNow(Date.now());
    }
  }, [active]);

  // The bookmark overlay is a second read, meaningful only with a session. It
  // runs for the visible tab whenever the rows change (first load, refresh,
  // append), so a preloaded neighbour picks its bookmarks up on show without a
  // page refetch. Guarded by a load ticket so a slower response from an earlier
  // query, sort, or before a user toggle cannot overwrite newer bookmark state.
  const storiesRef = useRef<{ key: string; stories: HnStory[] } | null>(null);
  const bookmarkTicketRef = useRef(createLoadTicket());
  const lastModeRef = useRef(
    new Map<string, "append" | "initial" | "refresh">()
  );
  useEffect(() => {
    if (!active || !userId || entry.stories.length === 0) {
      return;
    }
    if (
      storiesRef.current?.key === cacheKey &&
      storiesRef.current.stories === entry.stories
    ) {
      return;
    }
    const ticket = bookmarkTicketRef.current;
    const isCurrent = ticket.begin();
    let cancelled = false;
    void (async () => {
      const states = await fetchHnBookmarkStates(
        entry.stories.map((story) => story.id),
        { apiBase, cookie: await authClient.getCookie() }
      );
      if (!cancelled && isCurrent() && activeRef.current) {
        storiesRef.current = { key: cacheKey, stories: entry.stories };
        hnCache.setBookmarks(cacheKey, states);
      }
    })();
    return () => {
      cancelled = true;
      ticket.cancel();
    };
  }, [active, apiBase, cacheKey, entry.stories, userId]);

  const runLoad = useCallback(
    async (mode: "append" | "initial" | "refresh") => {
      lastModeRef.current.set(cacheKey, mode);
      const current = hnCache.read(cacheKey);
      const cookie = await authClient.getCookie();
      const options = { apiBase, cookie };
      const nextPage = mode === "append" ? current.page + 1 : 1;
      await hnCache.load(
        cacheKey,
        async () => {
          const page = await fetchHnPage(
            { page: nextPage, search, sort },
            options
          );
          return {
            hasMore: page.hasMore,
            page: nextPage,
            rateLimited: page.rateLimited,
            stories: page.stories,
          };
        },
        mode
      );
      const failure = hnCache.read(cacheKey).error;
      if (failure) {
        logWarn("hackernews.load_failed", { reason: failure });
      }
      if (!activeRef.current) {
        return;
      }
      setNow(Date.now());
    },
    [apiBase, cacheKey, search, sort]
  );

  useEffect(() => {
    if (!enabled) {
      return;
    }
    let cancelled = false;
    void (async () => {
      await hydrateHnCache();
      if (cancelled) {
        return;
      }
      const current = hnCache.read(cacheKey);
      if (current.status === "idle" || !hnCache.isFresh(cacheKey)) {
        void runLoad("initial");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [cacheKey, enabled, runLoad]);

  const refresh = useCallback(() => {
    void runLoad("refresh");
  }, [runLoad]);

  const retry = useCallback(() => {
    const failedMode = lastModeRef.current.get(cacheKey) ?? "initial";
    void runLoad(failedMode);
  }, [cacheKey, runLoad]);

  const fetchNext = useCallback(() => {
    if (!activeRef.current) {
      return;
    }
    const current = hnCache.read(cacheKey);
    if (current.status !== "success" || !current.hasMore) {
      return;
    }
    void runLoad("append");
  }, [cacheKey, runLoad]);

  const toggleBookmark = useCallback(
    async (story: HnStory): Promise<boolean> => {
      // Cancel any in-flight bookmark-states overlay read so it cannot revert
      // this optimistic toggle when it settles.
      bookmarkTicketRef.current.cancel();
      const next = !(hnCache.read(cacheKey).bookmarks[story.id] ?? false);
      hnCache.setBookmark(cacheKey, story.id, next);
      try {
        const ok = await setHnBookmark(story.id, next, {
          apiBase,
          cookie: await authClient.getCookie(),
        });
        if (!ok) {
          hnCache.setBookmark(cacheKey, story.id, !next);
          return false;
        }
        return true;
      } catch (error) {
        hnCache.setBookmark(cacheKey, story.id, !next);
        logWarn("hackernews.bookmark_failed", {
          reason: error instanceof Error ? error.message : String(error),
        });
        return false;
      }
    },
    [apiBase, cacheKey]
  );

  return {
    bookmarks: entry.bookmarks,
    error: entry.error,
    fetchNext,
    hasMore: entry.hasMore,
    now,
    rateLimited: entry.rateLimited,
    refresh,
    retry,
    status: entry.status,
    stories: entry.stories,
    toggleBookmark,
  };
}
