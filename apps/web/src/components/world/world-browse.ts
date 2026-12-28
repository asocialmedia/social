"use client";

import {
  networkPreferenceScope,
  defaultNetworkPreferences,
} from "@asm/protocols/discovery";
import type { NetworkSettings } from "@asm/protocols/discovery";
import {
  worldBrowseParams,
  checkWorldCursor,
} from "@asm/ui/lib/world-feed-client";
import { readWorldPage } from "@asm/ui/lib/world-stories";
import { infiniteQueryOptions } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";

import kyInstance from "@/lib/ky";
import { browserGcTime } from "@/lib/query-retention";

import { getPrefsSnapshot } from "./outlet-prefs";

export function worldBrowseOptions(
  viewer: string,
  scope: string,
  params: string
) {
  return infiniteQueryOptions({
    queryKey: ["world-feed", viewer, scope, params],
    initialPageParam: "",
    queryFn: async ({ pageParam, signal }) => {
      const page = await readWorldPage(
        (cursor) =>
          kyInstance.get(
            `/api/world/page?${params}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`,
            {
              signal,
              retry: 0,
              throwHttpErrors: false,
            }
          ),
        pageParam
      );
      checkWorldCursor(pageParam, page.nextCursor);
      return page;
    },
    getNextPageParam: (page, _pages, _last, used) =>
      page.nextCursor && !used.includes(page.nextCursor)
        ? page.nextCursor
        : undefined,
    gcTime: browserGcTime(10 * 60_000),
    staleTime: 5 * 60_000,
    retry: false,
    // The live reader stages updates for acceptance. Replaying every loaded
    // page on focus, reconnect or remount would move the reader's place.
    refetchOnMount: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
}

export function warmWorld(client: QueryClient, viewer: string) {
  const settings = viewer
    ? client.getQueryData<NetworkSettings>(["network-settings", viewer])
    : { preferences: defaultNetworkPreferences(), revision: 0 };
  if (!settings) {
    return;
  }
  const options = worldBrowseOptions(
    viewer,
    networkPreferenceScope(settings),
    worldBrowseParams(getPrefsSnapshot())
  );
  if (!client.getQueryData(options.queryKey)) {
    void client.prefetchInfiniteQuery(options);
  }
}
