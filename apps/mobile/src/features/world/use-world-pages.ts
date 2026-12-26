import { createFeedReadScheduler } from "@asm/protocols/discovery";
import { freshWorldStories, uniqueArticles } from "@asm/ui/lib/world-stories";
import type { WorldPage } from "@asm/ui/lib/world-stories";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { authClient } from "@/features/auth/lib/auth-client";
import { subscribeFeedEvents } from "@/features/feed/lib/feed-events";
import {
  refreshNetworkSettings,
  useNetworkStore,
} from "@/features/network/state/use-network-settings";
import { ResourceCache } from "@/lib/cache/resource-cache";
import { useCachedResource } from "@/lib/cache/use-cached-resource";
import { getApiBaseUrl } from "@/lib/network/api-env";
import { registerViewerCache } from "@/lib/offline/logout";

import { fetchWorld } from "./world-api";

export const feedCache = new ResourceCache<WorldPage>({
  maxEntries: 10,
  staleMs: 300_000,
});
registerViewerCache(() => feedCache.clear());
export async function worldOptions() {
  return { apiBase: getApiBaseUrl(), cookie: await authClient.getCookie() };
}
export function useWorldPages(
  params: string,
  viewer: string,
  scope: string,
  locale: string,
  enabled = true,
  live = enabled
) {
  const cacheKey = JSON.stringify([getApiBaseUrl(), viewer, scope, params]);
  const load = useCallback(
    async () => fetchWorld(await worldOptions(), params),
    [params]
  );
  const feed = useCachedResource(feedCache, enabled ? cacheKey : null, load);
  const [candidate, setCandidate] = useState<{
    key: string;
    page: WorldPage;
    first?: string;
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
          setCandidate({ key: cacheKey, page, first: before.stories[0].key });
        } else {
          feedCache.setData(cacheKey, page);
        }
      },
      1200 + Math.random() * 1800
    );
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
      scheduler.stop();
      unsubscribe();
    };
  }, [enabled, live, viewer, locale, params, cacheKey]);
  const incoming =
    enabled &&
    candidate?.key === cacheKey &&
    candidate.first === feed.data?.stories[0]?.key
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
  const [failed, setFailed] = useState("");
  const next = feed.data?.nextCursor;
  const more = useCallback(async () => {
    if (!enabled || !next || pending.current.has(cacheKey)) {
      return;
    }
    pending.current.add(cacheKey);
    try {
      const page = await fetchWorld(await worldOptions(), params, next);
      const current = feedCache.read(cacheKey).data;
      if (current?.nextCursor === next) {
        feedCache.setData(cacheKey, {
          ...current,
          nextCursor: page.nextCursor,
          stories: uniqueArticles([...current.stories, ...page.stories]),
        });
      }
      setFailed("");
    } catch {
      setFailed(next);
    }
    pending.current.delete(cacheKey);
  }, [enabled, next, params, cacheKey]);
  return {
    ...feed,
    fresh,
    accept,
    load,
    cacheKey,
    more,
    failed: Boolean(next) && next === failed,
  };
}
