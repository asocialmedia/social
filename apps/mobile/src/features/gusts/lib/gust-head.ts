import type { PostsPage } from "@/features/feed/lib/feed-types";
import type { NetworkRequestContext } from "@/features/network/lib/network-query";
import { ResourceCache } from "@/lib/cache/resource-cache";

import type { GustTab } from "./gusts-api";

// Only the first native page lives in memory. Never retain playback state,
// viewer interactions, paginated history, deep links or external media.
export const gustHeads = new ResourceCache<PostsPage>({
  maxEntries: 3,
  staleMs: 120_000,
});

export function gustHeadKey(
  api: string,
  viewer: string | null,
  tab: GustTab,
  network: NetworkRequestContext
) {
  return JSON.stringify([
    api,
    viewer,
    tab,
    network.profile,
    network.scope,
    network.locale,
  ]);
}

export function cachedGustHead(key: string) {
  if (!gustHeads.isFresh(key)) {
    return null;
  }
  const entry = gustHeads.read(key);
  return entry.status === "success" && entry.fetchedAt <= Date.now()
    ? entry.data
    : null;
}

export async function readGustHead(
  key: string,
  load: () => Promise<PostsPage>,
  refresh = false
) {
  const cached = !refresh && cachedGustHead(key);
  if (cached) {
    return cached;
  }
  await gustHeads.load(key, load, true);
  const entry = gustHeads.read(key);
  if (entry.error || !entry.data) {
    throw new Error(entry.error ?? "Gusts are no longer available");
  }
  return entry.data;
}
