import type { PostsPage } from "@asm/db";
import type {
  InfiniteData,
  QueryClient,
  QueryKey,
} from "@tanstack/react-query";
import { flushSync } from "react-dom";

import { browserGcTime } from "@/lib/query-retention";

// How long feed pages survive in cache without an observer. Outlives a
// post/media detour so coming back renders the cached pages instantly (no
// skeleton, no top-of-feed reset) instead of refetching.
export const FEED_CACHE_RETENTION_MS = browserGcTime(30 * 60 * 1000);

// A local interaction can clear React Query's invalidation flag. An expired
// snapshot still needs a real first page before it can paginate again.
function feedStaleTime({ state }: { state: { data: unknown } }) {
  const { data } = state;
  if (
    data &&
    typeof data === "object" &&
    "pages" in data &&
    Array.isArray(data.pages)
  ) {
    const [head] = data.pages;
    if (head?.needsHeadRefresh === true) {
      return 0;
    }
  }
  return Number.POSITIVE_INFINITY;
}

// Normal tab switches keep their scroll position. Expired previews stay
// visible during the replacement read, which supplies the new cursor.
export const FEED_QUERY_BEHAVIOR = {
  gcTime: FEED_CACHE_RETENTION_MS,
  refetchOnMount: true,
  refetchOnReconnect: false,
  refetchOnWindowFocus: false,
  staleTime: feedStaleTime,
} as const;

// Tie freshness to the cache entry so pagination and local row edits never advance it.
const feedHeadReads = new WeakMap<object, number>();

export function markFeedHeadRead(client: QueryClient, queryKey: QueryKey) {
  const query = client.getQueryCache().find({ exact: true, queryKey });
  if (query) {
    feedHeadReads.set(query, Date.now());
  }
}

export function readFeedHeadUpdatedAt(client: QueryClient, queryKey: QueryKey) {
  const query = client.getQueryCache().find({ exact: true, queryKey });
  if (!query || query.state.data === undefined) {
    return;
  }
  // A restored cache has no verified head read in this session.
  return feedHeadReads.get(query) ?? 0;
}

// A single post is dropped from a rendered feed for one of three reasons:
// it is the detail post this feed is nested under (`excludePostId`), it is
// already shown by a leading segment (`excludeIds`, e.g. a community lead), or
// the viewer dismissed it this session (`dismissedIds`). Centralised so the
// local list, the prop-sync reconciliation, and the cache-sync rebuild can
// never disagree about what belongs on screen.
export interface FeedExclusions {
  dismissedIds?: ReadonlySet<string>;
  excludeIds?: ReadonlySet<string>;
  excludePostId?: string;
}

export function filterFeedPosts<T extends { id: string }>(
  posts: readonly T[],
  exclusions: FeedExclusions = {}
): T[] {
  const { dismissedIds, excludeIds, excludePostId } = exclusions;
  return posts.filter((post) => {
    if (!post) {
      return false;
    }
    if (excludePostId !== undefined && post.id === excludePostId) {
      return false;
    }
    if (excludeIds?.has(post.id)) {
      return false;
    }
    return !dismissedIds?.has(post.id);
  });
}

// Merges freshly-probed posts into the head of an infinite feed cache. Used by
// the "new posts" badge so tapping it reveals content instantly (no refetch
// round-trip, no skeleton) while leaving pagination cursors untouched. Returns
// false when there was nothing new to add.
export function prependPostsToFeedCache(
  queryClient: QueryClient,
  queryKey: QueryKey,
  posts: PostsPage["posts"]
): boolean {
  if (posts.length === 0) {
    return false;
  }

  let added = false;
  queryClient.setQueryData<InfiniteData<PostsPage, string | null>>(
    queryKey,
    (old) => {
      if (!old || old.pages.length === 0) {
        return old;
      }
      const knownIds = new Set(
        old.pages.flatMap((page) => page.posts.map((post) => post.id))
      );
      const fresh = posts.filter((post) => !knownIds.has(post.id));
      if (fresh.length === 0) {
        return old;
      }
      added = true;
      const [firstPage, ...restPages] = old.pages;
      return {
        ...old,
        pages: [
          { ...firstPage, posts: [...fresh, ...firstPage.posts] },
          ...restPages,
        ],
      };
    }
  );
  return added;
}

// A just-published fleet is put at the head of the Latest tab so the reader
// lands on it the moment the tab is selected, instead of waiting for that tab
// to fetch. Two cases, because the tab may never have been opened:
//
//   - already cached: the post is prepended to page one, cursors untouched (the
//     same shape the new-content pill uses), and nothing is invalidated.
//   - never fetched: a single-page entry is seeded and then invalidated, so the
//     tab renders the post at once and refetches the real first page as soon as
//     it mounts. Invalidating is what stops the one-post seed from becoming the
//     tab's permanent contents.
export function showPublishedPostInFeedCache(
  queryClient: QueryClient,
  queryKey: QueryKey,
  post: PostsPage["posts"][number]
): void {
  const cached =
    queryClient.getQueryData<InfiniteData<PostsPage, string | null>>(queryKey);
  if (cached && cached.pages.length > 0) {
    prependPostsToFeedCache(queryClient, queryKey, [post]);
    return;
  }
  queryClient.setQueryData<InfiniteData<PostsPage, string | null>>(queryKey, {
    pageParams: [null],
    pages: [{ nextCursor: null, posts: [post] }],
  });
  void queryClient.invalidateQueries({ queryKey });
}

// Scrolls the nearest scrollable ancestor of `node` back to the top. Feeds live
// inside a shared scroll container rather than owning their own overflow, so
// walking up finds the right element on both the home tabs and the post page.
export function scrollFeedToTop(node: HTMLElement | null): void {
  let current = node;
  while (current) {
    if (
      /(?:auto|scroll)/.test(getComputedStyle(current).overflowY) &&
      current.scrollHeight > current.clientHeight
    ) {
      current.scrollTo({ behavior: "smooth", top: 0 });
      return;
    }
    current = current.parentElement;
  }
}

// Commit the new head before scrolling so prepend anchoring cannot cancel the jump.
export function revealFeedHead(
  node: HTMLElement | null,
  merge: () => void
): void {
  flushSync(merge);
  scrollFeedToTop(node);
}
