import { includesNativeSource } from "@asm/protocols/discovery";
import { useEffect } from "react";
import { AppState, Platform } from "react-native";

import { authClient } from "@/features/auth/lib/auth-client";
import { useFeedSourceStore } from "@/features/feed/state/feed-source-store";
import {
  resolveExploreTab,
  resolveGustResumeTab,
} from "@/features/feed/state/tab-store";
import type {
  ExploreTab,
  GustResumeTab,
} from "@/features/feed/state/tab-store";
import { useTabStore } from "@/features/feed/state/tab-store-native";
import type { NetworkRequestContext } from "@/features/network/lib/network-query";
import { useNetworkSettings } from "@/features/network/state/use-network-settings";
import { runAfterIdle } from "@/lib/lifecycle/after-idle";
import { mobileMark } from "@/lib/lifecycle/mobile-performance";
import { getApiBaseUrl } from "@/lib/network/api-env";
import { useConnectivity } from "@/lib/network/connectivity";

function warmTasks(
  viewer: string | undefined,
  request: NetworkRequestContext,
  exploreTab: ExploreTab,
  gustTab: GustResumeTab,
  nativeSource: boolean,
  current: () => boolean
) {
  const apiBase = getApiBaseUrl();
  const prepareExplore = async () => {
    const tab = exploreTab;
    if (tab === "people") {
      return;
    }
    const { hydrateExploreCache } =
      await import("@/features/explore/lib/explore-cache-native");
    await hydrateExploreCache();
    const { exploreCache, exploreCacheKey } =
      await import("@/features/explore/lib/explore-cache");
    const key = exploreCacheKey(
      apiBase,
      viewer,
      tab,
      `${request.scope}:${request.locale}:`
    );
    if (!current() || exploreCache.isFresh(key)) {
      return;
    }
    const { fetchExploreData } =
      await import("@/features/explore/lib/explore-api");
    if (!current()) {
      return;
    }
    await exploreCache.load(key, async () => ({
      prefetched: true,
      ...(await fetchExploreData(tab, "", null, {
        apiBase,
        cookie: await authClient.getCookie(),
        network: { ...request, surface: "explore", prefetch: true },
      })),
    }));
    if (current()) {
      mobileMark("warm.explore", { tab, ready: exploreCache.isFresh(key) });
    }
  };
  const prepareGusts = async () => {
    if (!nativeSource) {
      return;
    }
    const tab = gustTab;
    if (!viewer && tab !== "latest") {
      return;
    }
    const { cachedGustHead, gustHeadKey, readGustHead } =
      await import("@/features/gusts/lib/gust-head");
    const key = gustHeadKey(apiBase, viewer ?? null, tab, request);
    if (!current() || cachedGustHead(key)) {
      return;
    }
    const { fetchGustsPage } = await import("@/features/gusts/lib/gusts-api");
    if (!current()) {
      return;
    }
    await readGustHead(key, async () =>
      fetchGustsPage(
        {
          personalized: tab === "personalized",
          following: tab === "following",
        },
        {
          apiBase,
          cookie: await authClient.getCookie(),
          network: { ...request, prefetch: true },
        }
      )
    );
    if (current()) {
      mobileMark("warm.gust", { tab, ready: true });
    }
  };
  return [prepareExplore, prepareGusts];
}

// The first Home frame and neighbouring timeline take priority. Only request
// data for the remembered destinations, never render or play an offscreen reel.
export function useWarmFeeds(enabled: boolean, viewer: string | undefined) {
  const { ready, request } = useNetworkSettings();
  const offline = useConnectivity((state) => state.offline);
  const source = useFeedSourceStore((state) => state.source);
  const explore = useTabStore((state) => state.explore);
  const gust = useTabStore((state) =>
    viewer ? state.gustByUserId[viewer] : undefined
  );
  useEffect(() => {
    if (Platform.OS === "web" || !enabled || !ready || offline) {
      return;
    }
    let stopped = false;
    const current = () =>
      !stopped &&
      AppState.currentState === "active" &&
      !useConnectivity.getState().offline &&
      authClient.$store.atoms.session.get().data?.user?.id === viewer;
    let cancelIdle: (() => void) | undefined;
    const tasks = warmTasks(
      viewer,
      request,
      resolveExploreTab(null, Boolean(viewer), explore, true),
      resolveGustResumeTab(null, Boolean(viewer), gust, true),
      includesNativeSource(source),
      current
    );
    const schedule = () => {
      if (!current()) {
        return;
      }
      const task = tasks.shift();
      if (!task) {
        return;
      }
      cancelIdle = runAfterIdle(() => {
        if (!current()) {
          return;
        }
        void task()
          .catch(() => {
            // Speculative failure leaves the foreground retry path in charge.
          })
          .finally(schedule);
      });
    };
    const timer = setTimeout(schedule, 600);
    return () => {
      stopped = true;
      clearTimeout(timer);
      cancelIdle?.();
    };
  }, [enabled, ready, offline, viewer, source, request, explore, gust]);
}
