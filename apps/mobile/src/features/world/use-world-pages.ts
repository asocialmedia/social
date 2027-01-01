import {
  createFeedReadScheduler,
  networkPreferenceScope,
} from "@asm/protocols/discovery";
import { worldBrowseParams } from "@asm/ui/lib/world-feed-client";
import {
  freshWorldStories,
  uniqueArticles,
  WorldOrderChangedError,
} from "@asm/ui/lib/world-stories";
import type { WorldPage } from "@asm/ui/lib/world-stories";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { authClient } from "@/features/auth/lib/auth-client";
import { subscribeFeedEvents } from "@/features/feed/lib/feed-events";
import {
  GUEST_NETWORK_SETTINGS,
  refreshNetworkSettings,
  useNetworkStore,
} from "@/features/network/state/use-network-settings";
import { ResourceCache } from "@/lib/cache/resource-cache";
import { getApiBaseUrl } from "@/lib/network/api-env";
import { registerViewerCache } from "@/lib/offline/logout";
import { useReconnect } from "@/lib/offline/use-reconnect";

import { loadOutletPrefs } from "./outlet-prefs";
import { fetchWorld } from "./world-api";

export const feedCache = new ResourceCache<WorldPage>({
  maxEntries: 10,
  staleMs: 300_000,
});
registerViewerCache(() => feedCache.clear());
export async function worldOptions() {
  return { apiBase: getApiBaseUrl(), cookie: await authClient.getCookie() };
}
export function worldBrowseKey(viewer: string, scope: string, params: string) {
  return JSON.stringify([getApiBaseUrl(), viewer, scope, params]);
}

// Start during the press gesture so the route and its first page load in
// parallel. The screen joins the same in-flight ResourceCache request.
export async function warmWorld(viewer: string) {
  const prefs = await loadOutletPrefs();
  const state = useNetworkStore.getState();
  const confirmed = viewer
    ? state.entries[viewer]?.settings
    : GUEST_NETWORK_SETTINGS;
  if (!confirmed) {
    return;
  }
  const scope = `${networkPreferenceScope(confirmed)}:${state.generation}`;
  const params = worldBrowseParams(prefs);
  const key = worldBrowseKey(viewer, scope, params);
  if (feedCache.read(key).data) {
    return;
  }
  await feedCache.load(key, async () =>
    fetchWorld(await worldOptions(), params)
  );
}

export function nextWorldCursor(
  requestedCursor: string,
  returnedCursor: string | null
): string | null {
  if (!returnedCursor || returnedCursor === requestedCursor) {
    return null;
  }
  return returnedCursor;
}

export function useWorldPages(
  params: string,
  viewer: string,
  scope: string,
  locale: string,
  enabled = true,
  live = enabled
) {
  const cacheKey = worldBrowseKey(viewer, scope, params);
  const load = useCallback(
    async () => fetchWorld(await worldOptions(), params),
    [params]
  );
  const browse = new URLSearchParams(params).get("home") !== "1";
  const snapshot = useCallback(
    () => feedCache.read(enabled ? cacheKey : ""),
    [enabled, cacheKey]
  );
  const feed = useSyncExternalStore(feedCache.subscribe, snapshot, snapshot);
  const reload = useCallback(
    () => (enabled ? feedCache.load(cacheKey, load, true) : Promise.resolve()),
    [enabled, cacheKey, load]
  );
  const requestLive = useRef<(() => void) | null>(null);
  // Keep an already displayed order until explicit refresh or acceptance.
  // Reconnecting must not discard appended pages while the reader scrolls.
  useEffect(() => {
    if (enabled && (!browse || !feedCache.read(cacheKey).data)) {
      void feedCache.load(cacheKey, load);
    }
  }, [enabled, browse, cacheKey, load]);
  useReconnect(() => {
    if (browse && feed.data) {
      requestLive.current?.();
    } else {
      void reload();
    }
  });
  const [candidate, setCandidate] = useState<{
    key: string;
    page: WorldPage;
    first: WorldPage["stories"][number];
  } | null>(null);
  useEffect(() => {
    if (!live || !enabled) {
      return;
    }
    let stopped = false;
    const scheduler = createFeedReadScheduler(
      async () => {
        const before = feedCache.read(cacheKey).data;
        if (!before) {
          return;
        }
        const page = await fetchWorld(await worldOptions(), `${params}&live=1`);
        if (stopped || feedCache.read(cacheKey).data !== before) {
          return;
        }
        if (before.stories.length) {
          setCandidate({ key: cacheKey, page, first: before.stories[0] });
        } else {
          feedCache.setData(cacheKey, page);
        }
      },
      1200 + Math.random() * 1800,
      browse ? 90_000 : undefined
    );
    requestLive.current = scheduler.schedule;
    const cached = feedCache.read(cacheKey);
    if (browse && cached.data && Date.now() - cached.fetchedAt > 15_000) {
      scheduler.schedule();
    }
    const unsubscribe = subscribeFeedEvents(
      viewer || undefined,
      locale,
      (change) => {
        if (change.source === "network" && viewer) {
          const settings = useNetworkStore.getState().entries[viewer]?.settings;
          if (settings?.revision !== change.revision) {
            void refreshNetworkSettings(viewer, true);
          }
        }
        if (
          change.source === "world" ||
          (change.source === "connected" &&
            Date.now() - feedCache.read(cacheKey).fetchedAt > 15_000)
        ) {
          scheduler.schedule();
        }
      }
    );
    return () => {
      stopped = true;
      requestLive.current = null;
      scheduler.stop();
      unsubscribe();
    };
  }, [enabled, live, viewer, locale, params, cacheKey, browse]);
  const incoming =
    enabled &&
    candidate?.key === cacheKey &&
    candidate.first === feed.data?.stories[0]
      ? candidate.page
      : null;
  const fresh = useMemo(
    () =>
      incoming && feed.data
        ? freshWorldStories(feed.data.stories, incoming.stories)
        : [],
    [incoming, feed.data]
  );
  function accept() {
    if (incoming && fresh.length) {
      feedCache.setData(cacheKey, incoming);
    }
    setCandidate(null);
  }
  const pending = useRef(new Set<string>());
  const [loadingMoreKey, setLoadingMoreKey] = useState<string | null>(null);
  const [failed, setFailed] = useState<{
    key: string;
    stories: WorldPage["stories"];
    refresh: boolean;
  } | null>(null);
  const failure =
    failed?.key === cacheKey && feed.data?.stories === failed.stories
      ? failed
      : null;
  const next = feed.data?.nextCursor;
  const more = useCallback(async () => {
    const before = feedCache.read(cacheKey).data;
    if (
      !enabled ||
      !next ||
      before?.nextCursor !== next ||
      pending.current.has(cacheKey)
    ) {
      return;
    }
    pending.current.add(cacheKey);
    setLoadingMoreKey(cacheKey);
    try {
      const page = await fetchWorld(await worldOptions(), params, next);
      const current = feedCache.read(cacheKey).data;
      if (current?.nextCursor === next && current.stories === before.stories) {
        feedCache.setData(cacheKey, {
          ...current,
          opens: { ...current.opens, ...page.opens },
          nextCursor: nextWorldCursor(next, page.nextCursor),
          stories: uniqueArticles([...current.stories, ...page.stories]),
        });
      }
      setFailed((currentFailure) =>
        currentFailure?.key === cacheKey ? null : currentFailure
      );
    } catch (error) {
      setFailed({
        key: cacheKey,
        stories: before.stories,
        refresh: error instanceof WorldOrderChangedError,
      });
    }
    pending.current.delete(cacheKey);
    setLoadingMoreKey((currentKey) =>
      currentKey === cacheKey ? null : currentKey
    );
  }, [enabled, next, params, cacheKey]);
  return {
    ...feed,
    reload,
    fresh,
    accept,
    load,
    cacheKey,
    more: failure?.refresh ? reload : more,
    failed: Boolean(failure),
    errorRefresh: Boolean(failure?.refresh),
    loadingMore: loadingMoreKey === cacheKey,
  };
}
