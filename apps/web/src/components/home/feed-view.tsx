"use client";
import type { PostData } from "@asm/db";
import type { ExternalPost } from "@asm/protocols/contracts";
import {
  groupFeedUpdates,
  toggleUpdateGroup,
  mixFeedItems,
  isExternalTrendingPost,
  sendFeedMixReport,
} from "@asm/protocols/discovery";
import type { DiscoveryMode, FeedSource } from "@asm/protocols/discovery";
import {
  articleLinks,
  homeSlots,
  worldLeadSlot,
} from "@asm/ui/lib/world-stories";
import type { WorldEntry } from "@asm/ui/lib/world-stories";
import { hashKey, useQueryClient } from "@tanstack/react-query";
import type { QueryKey } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import React, { useEffect, useMemo, useRef, useState } from "react";

import { BlueskyPostCard } from "@/components/protocols/bluesky-post-card";
import { RecommendationTracker } from "@/components/recommendations/recommendation-tracker";
import { HomeStory } from "@/components/world/home-story";
import { useBoundedSourcePending } from "@/hooks/feed/use-bounded-source-pending";
import { useFeedExposures } from "@/hooks/feed/use-feed-exposures";
import { useNetworkSettings } from "@/hooks/feed/use-network-settings";
import { useSession } from "@/lib/auth/session-context";
import { observeFeedRow } from "@/lib/media/feed-lookahead";
import {
  forceInvalidatePostFeeds,
  repairStalePostCaches,
} from "@/lib/posts/cache-sync";
import { filterFeedPosts } from "@/lib/posts/feed-cache";
import { reconcileFeedOrder } from "@/lib/posts/feed-order";
import {
  networkPostAllowed,
  externalNetworkPostAllowed,
  networkPostRecommended,
  externalNetworkPostRecommended,
} from "@/lib/posts/network-content-policy";
import { restoredFeedIds } from "@/lib/posts/persisted-feeds";
import { normalizePostsData } from "@/lib/posts/post-normalize";
import { isTrendingPost } from "@/lib/posts/trending-eligibility";

import { groupPostsIntoThreads } from "./feed-thread-group";
import PostCard from "./feedview/post-card";

// A physical border stays visible at fractional zoom where a 1px-tall
// child inside a paint-contained row can round to zero device pixels.
const FEED_ROW = "border-border/60 flex flex-col border-b";
// Preserve the paint boundary without waiting for viewport detection at the head.
const LEADING_ROW = `${FEED_ROW} [contain:layout_style_paint]`;
const DEFERRED_ROW = `${FEED_ROW} [contain-intrinsic-block-size:auto_400px] [content-visibility:auto]`;
const EMPTY_WORLD: WorldEntry[] = [];
const EMPTY_EXTERNAL_POSTS: ExternalPost[] = [];
const DEFAULT_FEED_CACHE_KEY: QueryKey = ["post-feed", "for-you"];

interface FeedViewProps {
  groupUpdates?: boolean;
  deliveryMode?: DiscoveryMode;
  deliveryReady?: boolean;
  readDeliveryStart?: () => number | null;
  trending?: boolean;
  showEmpty?: boolean;
  respectInterests?: boolean;
  worldStories?: WorldEntry[];
  showWorldTail?: boolean;
  externalPosts?: ExternalPost[];
  source?: FeedSource;
  sourcesPending?: boolean;
  // A null timeout delegates the deadline to the parent and its loading UI.
  sourceWaitMs?: number | null;
  cacheKey?: QueryKey;
  observeCache?: boolean;
  // Extra ids to drop from the rendered feed, applied to both the server list
  // and every cache-synced update. Used when a leading segment already shows a
  // post that the trailing feed's own cache would reintroduce.
  excludeIds?: ReadonlySet<string>;
  excludePostId?: string;
  posts: PostData[];
  // Inside a community's own feed every post belongs to that community, so the
  // per-post a/<slug> attribution is redundant and is suppressed there.
  showCommunity?: boolean;
  // Ranked feeds (For-You, Trending) label a community post with a short
  // "Trending in a/<slug>" reason line; chronological feeds omit it.
  showCommunityReason?: boolean;
  sortBy?: "newest" | "server";
}

export const FeedView: React.FC<FeedViewProps> = ({
  posts: initialPosts,
  worldStories = EMPTY_WORLD,
  showWorldTail = false,
  externalPosts = EMPTY_EXTERNAL_POSTS,
  groupUpdates = false,
  deliveryMode,
  deliveryReady = false,
  readDeliveryStart,
  source = "all",
  sourcesPending: pendingSources = false,
  sourceWaitMs = 600,
  cacheKey = DEFAULT_FEED_CACHE_KEY,
  observeCache = true,
  excludeIds,
  excludePostId,
  showCommunity = true,
  showCommunityReason = false,
  sortBy = "newest",
  respectInterests = false,
  trending = false,
  showEmpty = true,
}) => {
  const sourcesPending = useBoundedSourcePending(pendingSources, sourceWaitMs);
  const MemoizedPostCard = useMemo(() => React.memo(PostCard), []);
  const queryClient = useQueryClient();
  const network = useNetworkSettings();
  const { user } = useSession();
  const oppositeSeen = useFeedExposures(
    user?.id ?? "guest",
    "home",
    String(cacheKey[1]),
    useMemo(
      () => restoredFeedIds(initialPosts, externalPosts),
      [initialPosts, externalPosts]
    )
  );
  const router = useRouter();
  const normalizedInitial = useMemo(
    () =>
      filterFeedPosts(normalizePostsData(initialPosts ?? []), {
        excludeIds,
        excludePostId,
      }),
    [initialPosts, excludeIds, excludePostId]
  );
  const [posts, setPosts] = useState<PostData[]>(normalizedInitial);
  // Posts the viewer dismissed with "Not interested" this session. Kept out of
  // every rebuild of `posts`, including the prop-sync below and any refetch
  // that reintroduces them.
  const [dismissedIds, setDismissedIds] = useState<ReadonlySet<string>>(
    () => new Set()
  );
  // The removed post data behind each dismissal, so Undo can put the exact post
  // back without a refetch. A plain id set is not enough: once the post is gone
  // from local state and the cache there is nothing left to restore it from.
  const removedPostsRef = useRef<Map<string, PostData>>(new Map());

  // Self-heal: stale `post.bookmarks` entries (pre-fix cache, persisted SSR
  // props, or optimistic drafts) crash `post.bookmarks.some` in production.
  // Patch them synchronously to `[]` so the render never throws, then
  // revalidate the server Data Cache (Next.js `use cache` / `fetchCache`) and
  // React Query feeds in the background. This respects `cacheComponents: true`
  // (`app` default) - `router.refresh()` revalidates the `use cache` segments
  // and `fetchCache` routes, while `forceInvalidatePostFeeds` refetches the
  // client `post-feed` queries that hydrated from `hydrateViewCounts`.
  useEffect(() => {
    const didRepair = repairStalePostCaches(queryClient);
    if (didRepair) {
      forceInvalidatePostFeeds(queryClient);
      router.refresh();
    }
  }, [queryClient, router]);

  useEffect(() => {
    if (!observeCache) {
      return;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const queryHash = hashKey(cacheKey);
    const unsubscribe = queryClient.getQueryCache().subscribe((event) => {
      if (
        event.type !== "updated" ||
        event.action.type !== "success" ||
        event.query.queryHash !== queryHash
      ) {
        return;
      }
      clearTimeout(timer);
      timer = setTimeout(() => {
        const feed = queryClient.getQueryData<{
          pages: { posts: PostData[] }[];
        }>(cacheKey);

        if (feed) {
          const updatedPosts = filterFeedPosts(
            normalizePostsData(feed.pages.flatMap((page) => page.posts)),
            { dismissedIds, excludeIds, excludePostId }
          );

          const uniquePosts = [
            ...new Map(updatedPosts.map((post) => [post.id, post])).values(),
          ];
          // eslint-disable-next-line react-compiler -- reflect cache updates into local feed state
          setPosts(uniquePosts);
        }
      }, 0);
    });

    return () => {
      unsubscribe();
      clearTimeout(timer);
    };
  }, [
    cacheKey,
    dismissedIds,
    excludeIds,
    excludePostId,
    observeCache,
    queryClient,
  ]);

  useEffect(() => {
    const handleNotInterested = (event: Event) => {
      const { detail } = event as CustomEvent<{ postId?: string }>;
      const postId = detail?.postId;
      if (!postId) {
        return;
      }
      // Remember the dismissal locally. The local list is filtered below, but
      // the prop-sync reconciliation (and any refetch that reintroduces the
      // post) rebuilds `posts` from the server props, which still contain it -
      // so without this set the post reappeared immediately when it happened to
      // be the feed's first item. Filtering by this set in `sortedPosts` keeps
      // it hidden for the session regardless.
      //
      // The cache is deliberately NOT mutated: Undo has to restore the post, and
      // a post filtered out of the shared cache has nothing left to restore from
      // (and would desync the cache from what the server holds). The id set is
      // the whole hide mechanism, so Undo is a pure, symmetric state change.
      setDismissedIds((current) =>
        current.has(postId) ? current : new Set([...current, postId])
      );
      setPosts((current) => {
        const removed = current.find((post) => post.id === postId);
        if (removed) {
          removedPostsRef.current.set(postId, removed);
        }
        return current.filter((post) => post.id !== postId);
      });
    };
    // Undo: clear the dismissal AND put the removed post back, since the id set
    // alone no longer contains the data to re-render it.
    const handleInterested = (event: Event) => {
      const { detail } = event as CustomEvent<{ postId?: string }>;
      const postId = detail?.postId;
      if (!postId) {
        return;
      }
      const restored = removedPostsRef.current.get(postId);
      if (restored) {
        removedPostsRef.current.delete(postId);
        setPosts((current) =>
          current.some((post) => post.id === postId)
            ? current
            : [restored, ...current]
        );
      }
      setDismissedIds((current) => {
        if (!current.has(postId)) {
          return current;
        }
        const next = new Set(current);
        next.delete(postId);
        return next;
      });
    };

    window.addEventListener(
      "recommendation:not-interested",
      handleNotInterested
    );
    window.addEventListener("recommendation:interested", handleInterested);
    return () => {
      window.removeEventListener(
        "recommendation:not-interested",
        handleNotInterested
      );
      window.removeEventListener("recommendation:interested", handleInterested);
    };
    // Only stable setters and a ref are used, so this subscribes once. The
    // cache is deliberately no longer touched here (Undo restores from the
    // removed-post snapshot), so cacheKey/queryClient are not dependencies.
  }, []);

  // Mirrors the last inputs seen by the prop-sync check below so fresh server
  // posts are adopted during render (the documented adjust-state pattern)
  // instead of from a cascading effect.
  const [syncInputs, setSyncInputs] = useState<{
    excludeIds: ReadonlySet<string> | undefined;
    excludePostId: string | undefined;
    initialPosts: PostData[];
    posts: PostData[];
  } | null>(null);

  if (
    syncInputs === null ||
    syncInputs.excludeIds !== excludeIds ||
    syncInputs.excludePostId !== excludePostId ||
    syncInputs.initialPosts !== normalizedInitial ||
    syncInputs.posts !== posts
  ) {
    const safeInitial = filterFeedPosts(normalizedInitial || [], {
      dismissedIds,
      excludeIds,
      excludePostId,
    });
    if (
      syncInputs === null ||
      syncInputs.initialPosts !== normalizedInitial ||
      syncInputs.excludeIds !== excludeIds ||
      syncInputs.excludePostId !== excludePostId
    ) {
      const uniquePosts = [
        ...new Map(safeInitial.map((post) => [post.id, post])).values(),
      ];
      setSyncInputs({
        excludeIds,
        excludePostId,
        initialPosts: normalizedInitial,
        posts: uniquePosts,
      });
      setPosts(uniquePosts);
    } else {
      setSyncInputs({
        excludeIds,
        excludePostId,
        initialPosts: normalizedInitial,
        posts,
      });
    }
  }

  const sortedPosts = useMemo(() => {
    const filtered = filterFeedPosts(posts, {
      dismissedIds,
      excludeIds,
      excludePostId,
    });
    if (sortBy === "server") {
      return filtered;
    }
    return filtered.toSorted(
      (a, b) =>
        new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  }, [posts, excludeIds, excludePostId, dismissedIds, sortBy]);

  const threadGroups = useMemo(
    () =>
      groupPostsIntoThreads(
        sortedPosts.filter(
          (post) =>
            (!trending || isTrendingPost(post)) &&
            network.ready &&
            (!respectInterests || !oppositeSeen.has(post.id)) &&
            (respectInterests
              ? networkPostRecommended(
                  post,
                  network.settings.preferences,
                  network.settings.topicScope
                )
              : networkPostAllowed(
                  post,
                  network.settings.preferences,
                  network.settings.topicScope
                ))
        )
      ),
    [
      sortedPosts,
      trending,
      network.ready,
      network.settings.preferences,
      network.settings.topicScope,
      respectInterests,
      oppositeSeen,
    ]
  );

  const mixedGroups = useMemo(
    () =>
      mixFeedItems(
        threadGroups,
        externalPosts.filter(
          (post) =>
            (!trending || isExternalTrendingPost(post)) &&
            network.ready &&
            (!respectInterests || !oppositeSeen.has(post.id)) &&
            (respectInterests
              ? externalNetworkPostRecommended(
                  post,
                  network.settings.preferences,
                  undefined,
                  network.settings.topicScope
                )
              : externalNetworkPostAllowed(
                  post,
                  network.settings.preferences,
                  network.settings.topicScope
                ))
        ),
        {
          createdAt: (group) => {
            let latest = "";
            for (const post of group.posts) {
              const createdAt = new Date(post.createdAt).toISOString();
              if (createdAt > latest) {
                latest = createdAt;
              }
            }
            return latest;
          },
          id: (group) => group.id,
          latest: sortBy === "newest",
          source,
        }
      ),
    [
      externalPosts,
      trending,
      oppositeSeen,
      respectInterests,
      network.ready,
      sortBy,
      source,
      threadGroups,
      network.settings.preferences,
      network.settings.topicScope,
    ]
  );
  // Stage arrivals until both sources finish so page-sized native batches do not get locked ahead of their peers.
  const stagedGroups = useMemo(() => {
    if (!sourcesPending) {
      return mixedGroups;
    }
    return [];
  }, [mixedGroups, sourcesPending]);
  const [orderedFeed, setOrderedFeed] = useState({
    input: stagedGroups,
    items: stagedGroups,
    sortBy,
    source,
  });
  let visibleGroups = orderedFeed.items;
  if (
    orderedFeed.input !== stagedGroups ||
    orderedFeed.sortBy !== sortBy ||
    orderedFeed.source !== source
  ) {
    let incoming = stagedGroups;
    if (sourcesPending && orderedFeed.items.length) {
      const previousIds = new Set(orderedFeed.items.map((item) => item.id));
      incoming = mixedGroups.filter((item) => previousIds.has(item.id));
    }
    // Latest already merges complete threads by timestamp. The ranked reconciler
    // would send a newly cleared mid-page arrival to the end of the entire feed.
    visibleGroups =
      deliveryMode !== "latest" &&
      orderedFeed.sortBy === sortBy &&
      orderedFeed.source === source
        ? reconcileFeedOrder(
            orderedFeed.items,
            incoming,
            [
              threadGroups.map((group) => `asm:${group.id}`),
              externalPosts.map((post) => `${post.source}:${post.id}`),
            ],
            sortBy === "server" && source === "all"
              ? (item) => item.kind
              : undefined
          )
        : incoming;
    setOrderedFeed({
      input: stagedGroups,
      items: visibleGroups,
      sortBy,
      source,
    });
  }
  const [openGroups, setOpenGroups] = useState<ReadonlySet<string>>(
    () => new Set()
  );
  const grouped = useMemo(
    () =>
      groupFeedUpdates(
        groupUpdates ? visibleGroups : [],
        (group) => (group.posts.length === 1 ? group.posts[0] : undefined),
        openGroups
      ),
    [visibleGroups, groupUpdates, openGroups]
  );
  const renderedGroups = groupUpdates ? grouped.rows : visibleGroups;
  const { slots, tail } = useMemo(
    () =>
      homeSlots(
        renderedGroups,
        worldStories,
        (entry) => entry.id,
        (entry) =>
          entry.kind === "asm"
            ? entry.value.posts.flatMap((post) => articleLinks(post.content))
            : [
                ...articleLinks(entry.value.text),
                entry.value.externalLink?.url ?? "",
              ],
        () => true,
        sortBy === "newest" ? (entry) => entry.createdAt : undefined,
        (entry) => entry.kind
      ),
    [renderedGroups, worldStories, sortBy]
  );
  const delivery = useRef({ firstAt: 0, reported: false });
  useEffect(() => {
    if (
      !deliveryMode ||
      !readDeliveryStart ||
      !user ||
      source !== "all" ||
      !renderedGroups.length
    ) {
      return;
    }
    const state = delivery.current;
    if (!state.firstAt) {
      state.firstAt = Date.now();
    }
    if (deliveryReady && !state.reported) {
      state.reported = true;
      const startedAt = readDeliveryStart() ?? state.firstAt;
      void sendFeedMixReport({
        client: "web",
        durationMs: Math.min(60_000, Math.max(0, state.firstAt - startedAt)),
        mode: deliveryMode,
        sources: renderedGroups.slice(0, 20).map((item) => item.kind),
      });
    }
  }, [
    deliveryMode,
    deliveryReady,
    readDeliveryStart,
    source,
    user,
    renderedGroups,
  ]);
  const leadStory = slots.get(worldLeadSlot);
  return (
    <div className="flex flex-col">
      {leadStory && <HomeStory key={leadStory.key} story={leadStory} />}
      {renderedGroups.map((entry, rowIndex) => {
        const rowClass = rowIndex < 2 ? LEADING_ROW : DEFERRED_ROW;
        const story = slots.get(entry.id);
        const updates = grouped.toggles.get(entry.id);
        const toggle = updates ? (
          <button
            type="button"
            aria-expanded={updates.expanded}
            className="text-primary hover:bg-muted min-h-11 w-full border-t px-4 py-2 text-sm font-semibold"
            onClick={() =>
              setOpenGroups((previous) => toggleUpdateGroup(previous, updates))
            }
          >
            {updates.expanded
              ? "Show fewer updates"
              : `Show ${updates.count} more updates`}
          </button>
        ) : null;
        if (entry.kind !== "asm") {
          return (
            <React.Fragment key={entry.id}>
              <div className={rowClass} ref={observeFeedRow}>
                <BlueskyPostCard
                  exposureFeed={String(cacheKey[1])}
                  isJoined={true}
                  post={entry.value}
                />
                {toggle}
              </div>
              {story && <HomeStory key={story.key} story={story} />}
            </React.Fragment>
          );
        }
        const group = entry.value;
        return (
          <React.Fragment key={group.id}>
            <div className={rowClass} ref={observeFeedRow}>
              {group.posts.map((post, index) => {
                const isFirst = index === 0;
                const isLast = index === group.posts.length - 1;
                const hasThreadParent = !isFirst;
                const hasThreadChild = !isLast;

                return (
                  <RecommendationTracker
                    exposureFeed={String(cacheKey[1])}
                    key={post.id}
                    postId={post.id}
                    networkToken={post.networkRecommendationToken}
                    networkSource="asm"
                    requestId={post.recommendation?.requestId}
                  >
                    <MemoizedPostCard
                      hasThreadChild={hasThreadChild}
                      hasThreadParent={hasThreadParent}
                      isJoined={true}
                      post={post}
                      showCommunity={showCommunity}
                      showCommunityReason={showCommunityReason}
                    />
                  </RecommendationTracker>
                );
              })}
              {toggle}
            </div>
            {story && <HomeStory key={story.key} story={story} />}
          </React.Fragment>
        );
      })}
      {(showWorldTail || !renderedGroups.length) &&
        tail.map((story) => <HomeStory key={story.key} story={story} />)}
      {showEmpty && mixedGroups.length === 0 && !tail.length && (
        <div className="flex flex-col items-center justify-center py-6 sm:py-8">
          <p className="text-muted-foreground text-center text-sm sm:text-base">
            {trending
              ? "Nothing is trending yet. Trending only shows posts that have already earned engagement."
              : "No posts to show here. Follow someone or create your first post."}
          </p>
        </div>
      )}
    </div>
  );
};
