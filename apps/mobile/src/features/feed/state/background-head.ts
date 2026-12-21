import type { NetworkRequestContext } from "@/features/network/lib/network-query";
import { readSnapshot } from "@/lib/cache/persistent-file";

import { cacheablePost } from "../lib/cacheable-post";
import type { FeedVariant } from "../lib/feed-api";
import type { PostsPage } from "../lib/feed-types";
import { normalizePostsData } from "../lib/feed-types";
import { reconcileFeedHead } from "./feed-store";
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
