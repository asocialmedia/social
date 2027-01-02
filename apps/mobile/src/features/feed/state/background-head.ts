import type { NetworkRequestContext } from "@/features/network/lib/network-query";
import { readSnapshot } from "@/lib/cache/persistent-file";

import { cacheablePost } from "../lib/cacheable-post";
import type { FeedVariant } from "../lib/feed-api";
import type { PostsPage } from "../lib/feed-types";
import { normalizePostsData } from "../lib/feed-types";
import { feedCache, hydrateFeedCache, reconcileFeedHead } from "./feed-store";
import type { TabFeed } from "./feed-store";

export interface BackgroundTarget {
  cacheKey: string;
  userId: string;
  variant: FeedVariant;
  network: NetworkRequestContext;
}

export const HEAD_CACHE = "scheduled-feed-head-v1";
export interface ScheduledHead {
  cacheKey: string;
  page: PostsPage;
}
let configure: ((target: BackgroundTarget | null) => void) | undefined;
export function installBackgroundScheduler(
  handler: NonNullable<typeof configure>
) {
  configure = handler;
}
export function selectBackgroundFeed(target: BackgroundTarget | null) {
  configure?.(target);
}

export function mergeScheduledHead(
  current: TabFeed,
  key: string,
  head: ScheduledHead,
  fetchedAt: number,
  now: number
): TabFeed {
  if (
    head?.cacheKey !== key ||
    !Number.isFinite(fetchedAt) ||
    fetchedAt <= current.fetchedAt ||
    fetchedAt > now ||
    now - fetchedAt > 30 * 60_000 ||
    !Array.isArray(head.page?.posts) ||
    !head.page.posts.length ||
    (current.status !== "success" &&
      current.status !== "idle" &&
      current.status !== "error")
  ) {
    return current;
  }
  const posts = normalizePostsData(head.page.posts.filter(cacheablePost));
  if (!posts.length) {
    return current;
  }
  const retain = current.pages.some((page) => page.length > 0);
  const cursor = head.page.nextCursor;
  return {
    ...current,
    ...(retain
      ? {}
      : {
          cursor,
          hasMore: Boolean(cursor),
          pageCursors: [cursor],
          archiveStart: undefined,
        }),
    pages: retain ? reconcileFeedHead(current.pages, posts) : [posts],
    fetchedAt,
    stale: true,
    status: "success",
    error: null,
  };
}

export async function readScheduledHead() {
  const snapshot = await readSnapshot<ScheduledHead>(HEAD_CACHE);
  const { head } = snapshot.entries;
  if (!head?.data?.cacheKey) {
    return;
  }
  const { safeFeedEntries } = await import("./feed-privacy");
  const eligible = await safeFeedEntries({ [head.data.cacheKey]: head });
  return eligible[head.data.cacheKey];
}

// Start the scheduled read beside normal disk hydration. A late result must
// never replace a newer foreground request or a different viewer's rows.
export async function preloadScheduledHead(
  viewer: string,
  currentViewer: () => string | undefined
) {
  const [head] = await Promise.all([readScheduledHead(), hydrateFeedCache()]);
  const key = head?.data.cacheKey;
  if (
    !head ||
    !key ||
    key.split(":")[1] !== viewer ||
    currentViewer() !== viewer
  ) {
    return;
  }
  const current = feedCache.get(key);
  // The active hook can stage this head in the pill. Priming it here would
  // silently prepend it before the saved reading order is available.
  if (current.restoredWindow && current.pages.some((page) => page.length)) {
    return;
  }
  const merged = mergeScheduledHead(
    current,
    key,
    head.data,
    head.fetchedAt,
    Date.now()
  );
  if (merged !== current) {
    feedCache.set(key, merged);
  }
}
