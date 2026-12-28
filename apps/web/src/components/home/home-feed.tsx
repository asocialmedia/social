"use client";
import type { PostData, PostsPage } from "@asm/db";
import type { ExternalPost } from "@asm/protocols/contracts";
import {
  includesNativeSource,
  externalSelection,
  discoveryMode,
  feedAvailability,
  filterExternalRecommendations,
  isExternalTrendingPost,
} from "@asm/protocols/discovery";
import type { FeedSource } from "@asm/protocols/discovery";
import { Button } from "@asm/ui/shadui/button";
import noFeedImage from "@assets/general/nofeed.png";
import {
  hashKey,
  useInfiniteQuery,
  useQueryClient,
} from "@tanstack/react-query";
import Image from "next/image";
import { useCallback, useEffect, useMemo, useRef } from "react";

import { useSession } from "@/app/(main)/session-provider";
import { FeedErrorState } from "@/components/feeds/feed-error-state";
import { FeedPullStatus } from "@/components/feeds/feed-pull-status";
import { NewContentPill } from "@/components/feeds/new-content-pill";
import InfiniteScrollContainer from "@/components/layouts/feed/infinite-scroll-container";
import FeedViewSkeleton from "@/components/layouts/skeletons/feed-view-skeleton";
import LoadMoreSkeleton from "@/components/layouts/skeletons/load-more-skeleton";
import { useBlueskyFeed } from "@/components/protocols/use-bluesky-feed";
import { useHomeStories } from "@/components/world/home-story";
import { useDiscoveryLocale } from "@/hooks/feed/use-discovery-locale";
import { useFeedBackoff } from "@/hooks/feed/use-feed-backoff";
import { useFeedExposures } from "@/hooks/feed/use-feed-exposures";
import { useFeedRecovery } from "@/hooks/feed/use-feed-recovery";
import { useNetworkSettings } from "@/hooks/feed/use-network-settings";
import { useNewContentProbe } from "@/hooks/feed/use-new-content-probe";
import { useSeamlessFeedHead } from "@/hooks/feed/use-seamless-feed-head";
import { useOffline } from "@/hooks/use-offline";
import kyInstance from "@/lib/ky";
import {
  nextFeedSegment,
  splitCommunityFirstSegments,
} from "@/lib/posts/community-first-feed";
import {
  FEED_QUERY_BEHAVIOR,
  prependPostsToFeedCache,
  markFeedHeadRead,
  readFeedHeadUpdatedAt,
  revealFeedHead,
} from "@/lib/posts/feed-cache";
import { feedContinuationDelay } from "@/lib/posts/feed-pagination";
import {
  activeNetworkInterests,
  networkPostRecommended,
  networkPostAllowed,
} from "@/lib/posts/network-content-policy";
import type { PresentedPost } from "@/lib/posts/presentation";
import { externalPostView } from "@/lib/posts/presentation";
import { readFeedPage } from "@/lib/posts/read-feed-page";
import { isTrendingPost } from "@/lib/posts/trending-eligibility";
import {
  useFeedSourceStore,
  useExternalExclusions,
} from "@/store/feed-source-store";

import { FeedExplanationContext } from "./feed-explanation";
import { FeedView } from "./feed-view";
import FeedEnd from "./feedview/feed-end";

interface HomeFeedProps {
  initialGuestExternalPosts?: ExternalPost[];
  initialGuestPosts?: PostData[];
  // When set, the community's own posts lead the feed and the global feed
  // follows once they run out (or the lead segment caps out). Used on a
  // community post's detail page so "more content" stays inside the community
  // before opening up to the wider platform.
  communitySlug?: string;
  excludePostId?: string;
  relatedExternal?: boolean;
  excludeExternalUri?: string;
  variant?: "latest" | "personalized" | "trending" | "global";
}

// How many community pages lead the feed before the global feed takes over.
// Without a cap a large community would page forever and the platform posts
// would never surface; two pages (40 posts) is enough context to read as
// "more from this community" without starving the global segment.
const COMMUNITY_LEAD_PAGE_LIMIT = 2;

// Named export kept for the feed-behavior test; the values live in the shared
// feed-cache module so Following and Gusts cannot drift from it.
export const HOME_FEED_QUERY_BEHAVIOR = FEED_QUERY_BEHAVIOR;

// Flattens infinite pages into a unique post list, dropping the current post.
// Rank shifts between paginated refetches can land the same post on two pages
// (tail of one, head of the next); React keys demand uniqueness.
function flattenUniquePosts(
  pages: PostsPage[] | undefined,
  excludePostId: string | undefined
) {
  const list = (pages?.flatMap((page) => page.posts) || [])
    .filter(Boolean)
    .filter((post) => post.id !== excludePostId);
  return [...new Map(list.map((post) => [post.id, post])).values()];
}

// Only the chronological feed orders by recency, and only there is the top row
// a reliable "did anything arrive?" signal: a post published a second ago is
// always the top row. A RANKED feed (for-you, trending) can hold the exact same
// top row while a new post lands at position eight, so asking it for one row -
// and then treating "same top id" as "nothing new" - would hide the arrival the
// probe exists to catch. Ranked feeds probe the full head page and diff it as a
// set instead; the one-row shortcut stays a latest-feed optimization.
//
// Exported (like HOME_FEED_QUERY_BEHAVIOR) so the test can pin the rule rather
// than a comment.
export function probeOrdersNewestFirst(
  variant: HomeFeedProps["variant"]
): boolean {
  return variant === "latest";
}

export function feedIsRanked(variant: HomeFeedProps["variant"]): boolean {
  return (
    variant === "personalized" || variant === "global" || variant === "trending"
  );
}

export default function HomeFeed({
  initialGuestExternalPosts,
  initialGuestPosts,
  variant = "personalized",
  excludePostId,
  communitySlug,
  relatedExternal = false,
  excludeExternalUri,
}: HomeFeedProps) {
  const { user } = useSession();
  const deliveryStartedAt = useRef<number | null>(null);
  useEffect(() => {
    deliveryStartedAt.current = Date.now();
  }, []);
  const readDeliveryStart = useCallback(() => deliveryStartedAt.current, []);
  const canUseGuestBootstrap =
    !user && variant === "latest" && !communitySlug && !excludePostId;
  const hasGuestBootstrap =
    canUseGuestBootstrap &&
    Boolean(initialGuestPosts?.length || initialGuestExternalPosts?.length);
  const selectedSource = useFeedSourceStore((state) => state.source);
  const excluded = useExternalExclusions(user?.id ?? "guest");
  const allowExternal = !communitySlug && (!excludePostId || relatedExternal);
  let source = allowExternal ? selectedSource : "asm";
  if (relatedExternal) {
    source = "all";
  }
  const activeDiscoveryMode = discoveryMode(variant);
  const includeBluesky = source !== "asm";
  const external = useBlueskyFeed(
    activeDiscoveryMode,
    allowExternal && includeBluesky,
    user?.id ?? "guest",
    "all",
    false,
    "home",
    externalSelection(source)
  );
  const externalPosts = useMemo(
    () =>
      filterExternalRecommendations(
        external.data?.pages.flatMap((page) => page.items) ??
          (canUseGuestBootstrap ? (initialGuestExternalPosts ?? []) : []),
        excluded
      ).filter(
        (post) =>
          post.id !== excludeExternalUri &&
          post.id !== excludePostId &&
          (variant !== "trending" || isExternalTrendingPost(post))
      ),
    [
      external.data,
      excluded,
      excludePostId,
      excludeExternalUri,
      variant,
      canUseGuestBootstrap,
      initialGuestExternalPosts,
    ]
  );
  const isTrending = variant === "trending";
  const network = useNetworkSettings();
  const { locale } = useDiscoveryLocale();
  const respectInterests = variant !== "latest" && source !== "asm";
  const networkParams = {
    locale,
    network: network.scope,
    profile: network.settings.preferences.activeProfileId,
    source,
  };
  const isLatest = variant === "latest";
  const isPersonalized = variant === "personalized" || variant === "global";
  let feedKey = "for-you";
  let endpoint = "/api/posts/for-you";
  if (isTrending) {
    feedKey = "trending";
    endpoint = "/api/posts/trending";
  } else if (isLatest) {
    feedKey = "latest";
    endpoint = "/api/posts/latest";
  }
  const isRankedFeed = feedIsRanked(variant);
  const oppositeSeen = useFeedExposures(user?.id ?? "guest", "home", feedKey);
  const probeSupportsSingleRow = probeOrdersNewestFirst(variant);
  const queryKey = useMemo(() => {
    const key = [
      "post-feed",
      feedKey,
      user?.id ?? "guest",
      network.scope,
      locale,
      source === "asm" ? "native" : "focused",
    ];
    if (isTrending) {
      key.push("engaged-v1");
    }
    return key;
  }, [feedKey, user?.id, network.scope, locale, isTrending, source]);

  // The community segment reuses the community feed's exact query key, so the
  // page shares one cache entry with the community page's own feed (no separate
  // fetch when moving between them). Declared before the global query so the
  // global one can wait on the community segment's state.
  const communityQueryKey = useMemo(
    () => ["community-feed", communitySlug ?? "", "new"],
    [communitySlug]
  );
  const {
    data: communityData,
    fetchNextPage: fetchNextCommunityPage,
    hasNextPage: communityHasNextPage,
    isFetching: isFetchingCommunity,
    isFetchingNextPage: isFetchingNextCommunityPage,
    refetch: refetchCommunity,
    status: communityStatus,
  } = useInfiniteQuery({
    enabled: Boolean(communitySlug),
    getNextPageParam: (lastPage: PostsPage) => lastPage.nextCursor,
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }: { pageParam: string | null }) =>
      kyInstance
        .get(`/api/communities/${communitySlug}/posts`, {
          searchParams: {
            sort: "new",
            ...(pageParam ? { cursor: pageParam } : {}),
          },
        })
        .json<PostsPage>(),
    queryKey: communityQueryKey,
    ...HOME_FEED_QUERY_BEHAVIOR,
    refetchOnReconnect: (query) => !query.state.data,
  });

  const communityPosts = useMemo(
    () => flattenUniquePosts(communityData?.pages, excludePostId),
    [communityData?.pages, excludePostId]
  );
  const hasCommunityLead = Boolean(communitySlug) && communityPosts.length > 0;
  // The community segment yields to the global feed once it runs out of pages
  // or hits the lead cap. An EMPTY list only counts as exhausted once the query
  // has SETTLED: while it is still loading the segment must not be judged
  // finished, or the global feed would start rendering underneath and then get
  // shoved down when community page one lands above it. An error, by contrast,
  // degrades straight to the global feed.
  let communityExhausted = true;
  if (communitySlug && communityStatus === "pending") {
    communityExhausted = false;
  } else if (communitySlug && communityStatus === "success") {
    communityExhausted =
      communityPosts.length === 0 ||
      (communityData?.pages.length ?? 0) >= COMMUNITY_LEAD_PAGE_LIMIT ||
      communityHasNextPage === false;
  }
  const communityStillLeading = hasCommunityLead && !communityExhausted;

  // The global feed is held back until the community segment is done, so its
  // first page cannot render under the community posts and then get shunted
  // down when a later community page loads in above it.
  const queryClient = useQueryClient();
  const offline = useOffline();
  const globalEnabled = !communitySlug || communityExhausted;
  const {
    data,
    fetchNextPage,
    hasNextPage: globalHasNextPage,
    isFetchedAfterMount,
    isFetching,
    isFetchingNextPage: isFetchingNextGlobalPage,
    status: globalStatus,
    dataUpdatedAt,
  } = useInfiniteQuery({
    enabled: globalEnabled && includesNativeSource(source) && network.ready,
    getNextPageParam: (lastPage: PostsPage) => lastPage.nextCursor,
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam, signal }) => {
      const current = queryClient.getQueryData<{ pages: PostsPage[] }>(
        queryKey
      );
      const page = await readFeedPage<PostsPage>(
        (cursor) =>
          kyInstance.get(endpoint, {
            retry: 0,
            searchParams: { ...networkParams, ...(cursor ? { cursor } : {}) },
            signal,
            throwHttpErrors: false,
          }),
        pageParam,
        new Set(
          current?.pages.flatMap((entry) => entry.posts.map((post) => post.id))
        )
      );
      if (!pageParam && !signal.aborted) {
        markFeedHeadRead(queryClient, queryKey);
      }
      return page;
    },
    queryKey,
    ...HOME_FEED_QUERY_BEHAVIOR,
    refetchOnReconnect: (query) => !query.state.data,
  });
  useFeedRecovery({
    enabled:
      includesNativeSource(source) &&
      Boolean(data) &&
      Boolean(globalHasNextPage),
    failed: globalStatus === "error",
    fetching: isFetching,
    resetKey: hashKey(queryKey),
    retry: () => fetchNextPage({ cancelRefetch: false }),
    updatedAt: dataUpdatedAt,
  });
  const globalPosts = useMemo(() => {
    const posts = flattenUniquePosts(data?.pages, excludePostId);
    return posts.length || !canUseGuestBootstrap
      ? posts
      : (initialGuestPosts ?? []);
  }, [data?.pages, excludePostId, canUseGuestBootstrap, initialGuestPosts]);
  // A post can sit in the community query and the global query's window at the
  // same time; the community copy already leads, so drop the duplicate.
  const { communityPosts: leadPosts, globalPosts: visibleGlobalPosts } =
    useMemo(
      () =>
        splitCommunityFirstSegments({
          communityPosts,
          globalPosts,
        }),
      [communityPosts, globalPosts]
    );
  const communityIds = useMemo(
    () => new Set(leadPosts.map((post) => post.id)),
    [leadPosts]
  );
  // The archive endpoint is chronological and cannot stand in for a ranked feed.
  const useArchive =
    isLatest &&
    source === "all" &&
    allowExternal &&
    !excludePostId &&
    network.ready &&
    (external.sourceDeferred || external.isError) &&
    (globalStatus === "error" ||
      (globalStatus === "success" && !globalHasNextPage));
  const archiveKey = [
    "home-asm-archive",
    feedKey,
    user?.id ?? "guest",
    network.scope,
  ];
  const archive = useInfiniteQuery({
    enabled: useArchive,
    getNextPageParam: (page: PostsPage) => page.nextCursor,
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) =>
      readFeedPage<PostsPage>(
        (cursor) =>
          kyInstance.get("/api/posts/latest", {
            retry: 0,
            searchParams: {
              archive: "1",
              mode: discoveryMode(variant),
              ...(cursor ? { cursor } : {}),
            },
            signal,
            throwHttpErrors: false,
          }),
        pageParam,
        new Set()
      ),
    queryKey: archiveKey,
    ...HOME_FEED_QUERY_BEHAVIOR,
    refetchOnReconnect: (query) => !query.state.data,
  });
  const archivePosts = useMemo(() => {
    if (!isLatest || source !== "all" || !allowExternal || excludePostId) {
      return [];
    }
    const visible = new Set(visibleGlobalPosts.map((post) => post.id));
    return flattenUniquePosts(archive.data?.pages, excludePostId).filter(
      (post) => !visible.has(post.id)
    );
  }, [
    allowExternal,
    archive.data?.pages,
    excludePostId,
    isLatest,
    source,
    visibleGlobalPosts,
  ]);

  // The first global fetch after the community segment finishes; counted as a
  // pending page so the end-of-feed marker does not flash before it lands.
  const globalInitialLoading =
    includesNativeSource(source) && globalEnabled && globalStatus === "pending";
  const externalInitialLoading =
    allowExternal && includeBluesky && external.isPending;
  const initialSourceLoading = globalInitialLoading || externalInitialLoading;
  const hasNextPage =
    (includesNativeSource(source) &&
      (communityStillLeading ||
        globalInitialLoading ||
        Boolean(globalHasNextPage))) ||
    (allowExternal && source !== "asm" && Boolean(external.hasNextPage)) ||
    (useArchive && Boolean(archive.hasNextPage));

  const feedRootRef = useRef<HTMLDivElement>(null);

  // Head-only probe: new posts from other people collect in `newPosts` and are
  // surfaced as an avatar badge. The rendered feed and its scroll position stay
  // exactly where they are until the viewer returns to the top or taps the badge. The probe is about
  // the global feed, so it stays off while a community segment leads.
  const {
    clearNewItems,
    newItems: newPosts,
    probeNow,
  } = useNewContentProbe({
    feedQueryKey: queryKey,
    enabled:
      network.ready &&
      globalStatus === "success" &&
      !excludePostId &&
      !communitySlug &&
      includesNativeSource(source),
    eventSource: "asm",
    fetchHead: async (signal, expired) => {
      // Cheap first, and only where it is sound: one row answers "did anything
      // arrive?" on a recency-ordered feed. The full head page - twenty
      // viewer-resolved posts, their vote and bookmark joins, and a view count
      // read for all twenty - is only worth fetching once that row says
      // something new, which on an idle screen is almost never. Same badge,
      // same merge, a fraction of the work per event. A ranked feed skips the
      // shortcut and pays for the page, because its new post is not obliged to
      // be sitting at the top.
      if (!expired && probeSupportsSingleRow && globalPosts.length > 0) {
        const head = await kyInstance
          .get(endpoint, {
            searchParams: { ...networkParams, refresh: "1", take: 1 },
            signal,
          })
          .json<PostsPage>();
        if (globalPosts.some((post) => post.id === head.posts[0]?.id)) {
          return [];
        }
      }
      let probeEndpoint = endpoint;
      if (!expired && isRankedFeed && !isTrending) {
        probeEndpoint = "/api/posts/latest";
      }
      const fresh = await kyInstance
        .get(probeEndpoint, {
          searchParams: { ...networkParams, refresh: "1" },
          signal,
        })
        .json<PostsPage>();
      if (probeEndpoint === endpoint && !signal.aborted) {
        markFeedHeadRead(queryClient, queryKey);
      }
      return isTrending ? fresh.posts.filter(isTrendingPost) : fresh.posts;
    },
    filter: (post) =>
      (!respectInterests || !oppositeSeen.has(post.id)) &&
      (!isTrending || isTrendingPost(post)) &&
      (respectInterests ? networkPostRecommended : networkPostAllowed)(
        post,
        network.settings.preferences,
        network.settings.topicScope
      ),
    order: isRankedFeed ? "ranked" : "newest-first",
    probeOnMount: !isFetchedAfterMount,
    readHeadUpdatedAt: () => readFeedHeadUpdatedAt(queryClient, queryKey),
    resetKey: `${feedKey}:${user?.id ?? "guest"}:${network.scope}:${locale}`,
    visible: globalPosts,
  });

  const nativeBackoff = useFeedBackoff(
    dataUpdatedAt,
    globalHasNextPage
      ? feedContinuationDelay(data?.pages, (page) => page.posts)
      : 0
  );
  const externalBackoff = useFeedBackoff(
    external.dataUpdatedAt,
    external.hasNextPage
      ? feedContinuationDelay(external.data?.pages, (page) => page.items)
      : 0
  );
  const archiveBackoff = useFeedBackoff(
    archive.dataUpdatedAt,
    useArchive && archive.hasNextPage
      ? feedContinuationDelay(archive.data?.pages, (page) => page.posts)
      : 0
  );

  const handleBottomReached = useCallback(
    (retry = false) => {
      if (offline) {
        return;
      }
      if (
        allowExternal &&
        source !== "asm" &&
        external.hasNextPage &&
        !external.isFetching &&
        ((!external.isError && !externalBackoff) || retry)
      ) {
        void external.fetchNextPage({ cancelRefetch: false });
      }
      if (!includesNativeSource(source)) {
        return;
      }
      const segment = nextFeedSegment({
        communityExhausted,
        globalHasNextPage: Boolean(globalHasNextPage),
        hasCommunityLead,
      });
      if (segment === "community") {
        if (!isFetchingNextCommunityPage) {
          fetchNextCommunityPage({ cancelRefetch: false });
        }
        return;
      }
      if (
        segment === "global" &&
        !isFetching &&
        ((globalStatus !== "error" && !nativeBackoff) || retry)
      ) {
        fetchNextPage({ cancelRefetch: false });
      }
      if (
        useArchive &&
        archive.hasNextPage &&
        !archive.isFetching &&
        ((!archive.isError && !archiveBackoff) || retry)
      ) {
        void archive.fetchNextPage({ cancelRefetch: false });
      }
    },
    [
      offline,
      allowExternal,
      archiveBackoff,
      externalBackoff,
      nativeBackoff,
      archive,
      source,
      external,
      globalStatus,
      communityExhausted,
      fetchNextCommunityPage,
      fetchNextPage,
      globalHasNextPage,
      hasCommunityLead,
      isFetching,
      isFetchingNextCommunityPage,
      useArchive,
    ]
  );

  // Merge the probed posts straight into the head of the cached feed, then
  // optionally bring the viewer up to meet them.
  const revealNewPosts = useCallback(() => {
    if (includesNativeSource(source)) {
      clearNewItems();
      prependPostsToFeedCache(queryClient, queryKey, newPosts);
    }
    if (source !== "asm") {
      external.showNewItems();
    }
  }, [clearNewItems, newPosts, queryClient, queryKey, external, source]);

  // A community segment that is still loading leads the render; a failed
  // community fetch degrades to the global feed rather than blanking the page,
  // and a failed global fetch never hides a community segment that loaded.
  const communityPending =
    Boolean(communitySlug) && communityStatus === "pending";
  const communityFailed = Boolean(communitySlug) && communityStatus === "error";
  const retryFailedSources = useCallback(() => {
    if (useArchive && archive.isError) {
      if (archive.isFetchNextPageError && archive.hasNextPage) {
        void archive.fetchNextPage({ cancelRefetch: false });
      } else {
        void archive.refetch();
      }
    }
    if (communityFailed) {
      if (communityHasNextPage) {
        void fetchNextCommunityPage({ cancelRefetch: false });
      } else {
        void refetchCommunity({ cancelRefetch: false });
      }
    }
    if (allowExternal && includeBluesky && external.isError) {
      if (external.hasNextPage) {
        void external.fetchNextPage({ cancelRefetch: false });
      } else {
        void external.refetch();
      }
    }
    if (includesNativeSource(source) && globalStatus === "error") {
      if (globalHasNextPage) {
        void fetchNextPage({ cancelRefetch: false });
      } else {
        void queryClient.invalidateQueries({ queryKey });
      }
    }
  }, [
    allowExternal,
    archive,
    includeBluesky,
    source,
    communityFailed,
    communityHasNextPage,
    external,
    fetchNextCommunityPage,
    fetchNextPage,
    globalHasNextPage,
    globalStatus,
    queryClient,
    queryKey,
    refetchCommunity,
    useArchive,
  ]);
  const showCommunitySection = hasCommunityLead && !communityFailed;
  const {
    stories: worldStories,
    hasMore: worldHasMore,
    more: moreWorld,
    loadingMore: worldLoading,
    failed: worldFailed,
    fresh: worldFresh,
    accept: acceptWorld,
  } = useHomeStories(
    Boolean(user) &&
      network.ready &&
      source === "all" &&
      (isPersonalized || isLatest || isTrending) &&
      !excludePostId &&
      allowExternal,
    user?.id ?? "",
    network.scope,
    network.settings.preferences.activeProfileId,
    visibleGlobalPosts.length + externalPosts.length,
    variant,
    isLatest
      ? 0
      : externalPosts.filter((post) => post.source === "bluesky").length
  );
  const hasAnyPosts =
    worldStories.length > 0 ||
    showCommunitySection ||
    archivePosts.length > 0 ||
    (includesNativeSource(source) && visibleGlobalPosts.length > 0) ||
    (allowExternal && source !== "asm" && externalPosts.length > 0);
  const sourceFailed =
    (useArchive && archive.isError) ||
    (includesNativeSource(source) &&
      (communityFailed || globalStatus === "error")) ||
    (allowExternal && includeBluesky && external.isError);

  const waitingForBluesky =
    allowExternal &&
    includeBluesky &&
    !hasAnyPosts &&
    external.sourceDeferred &&
    !(useArchive && archive.isError);
  const availability = feedAvailability({
    count: hasAnyPosts ? 1 : 0,
    externalEnabled: allowExternal && includeBluesky,
    externalError: external.isError,
    externalLoading:
      external.isPending ||
      waitingForBluesky ||
      (external.isFetching && !external.isFetchingNextPage),
    nativeEnabled: includesNativeSource(source),
    nativeError:
      communityFailed ||
      globalStatus === "error" ||
      (useArchive && archive.isError),
    nativeLoading:
      communityPending ||
      globalStatus === "pending" ||
      (useArchive && archive.isPending),
  });
  const headNotice = useSeamlessFeedHead<PresentedPost>({
    holdAtHead: true,
    count:
      (includesNativeSource(source) ? newPosts.length : 0) +
      (source === "asm" ? 0 : external.newItems.length),
    enabled: network.ready && !excludePostId && !communitySlug,
    merge: revealNewPosts,
    paging: isFetchingNextGlobalPage || external.isFetchingNextPage,
    pendingItems: [
      ...(includesNativeSource(source) ? newPosts : []),
      ...(source === "asm" ? [] : external.newItems.map(externalPostView)),
    ],
    probe: () =>
      Promise.all([
        includesNativeSource(source) ? probeNow() : Promise.resolve(),
        source === "asm" ? Promise.resolve() : external.probeNow(),
      ]),
    refreshing:
      (isFetching && !isFetchingNextGlobalPage) ||
      (external.isFetching && !external.isFetchingNextPage),
    root: feedRootRef,
    scope: `${hashKey(queryKey)}:${source}`,
  });

  const showNewPosts = useCallback(() => {
    revealFeedHead(feedRootRef.current, () => {
      acceptWorld();
      headNotice.acknowledge();
      revealNewPosts();
    });
  }, [acceptWorld, revealNewPosts, headNotice]);

  const manualContinuation =
    hasNextPage &&
    sourceFailed &&
    !isFetching &&
    !external.isFetching &&
    !isFetchingCommunity ? (
      <div className="flex justify-center p-4">
        <Button
          onClick={() => {
            if (communityFailed) {
              retryFailedSources();
              handleBottomReached();
            } else {
              handleBottomReached(true);
            }
          }}
          variant="premium"
        >
          Load more posts
        </Button>
      </div>
    ) : null;

  if (offline && !hasAnyPosts) {
    return (
      <div
        ref={feedRootRef}
        className="mx-auto max-w-sm px-6 py-14 text-center"
      >
        <Image
          src={noFeedImage}
          width={100}
          height={100}
          alt=""
          className="mx-auto mb-4"
        />
        <h2 className="text-base font-semibold">No saved posts in this feed</h2>
        <p className="text-muted-foreground mt-1 text-sm">
          Try a tab you’ve already opened. This feed will update when you’re
          back online.
        </p>
      </div>
    );
  }
  if (!network.ready && network.isError) {
    return (
      <FeedErrorState
        message="We couldn’t load your feed preferences. Please try again."
        onRetry={() => {
          void network.refetch();
        }}
        isRetrying={network.isFetching}
      />
    );
  }

  if (availability === "error") {
    return (
      <div ref={feedRootRef}>
        <FeedErrorState
          message="We couldn’t load your feed right now. Please try again in a moment."
          onRetry={retryFailedSources}
        />
        {manualContinuation}
      </div>
    );
  }

  // Block on a skeleton only while nothing at all can be shown yet: a resolved
  // community segment renders immediately even if the global feed is still in
  // flight behind it.
  if (availability === "loading") {
    return (
      <div ref={feedRootRef}>
        <FeedViewSkeleton source={source} />
        {waitingForBluesky && !external.isFetching ? (
          <div className="flex justify-center p-4">
            <Button
              onClick={() => {
                retryFailedSources();
                void external.refetch();
              }}
              variant="premium"
            >
              Retry feed
            </Button>
          </div>
        ) : null}
      </div>
    );
  }

  let emptyTitle = "No personalized Fleets to show here.";
  let emptyDescription =
    "Your feed will learn from what you read, amplify, bookmark, and discuss.";
  if (isTrending) {
    emptyTitle = "No trending fleets yet.";
    emptyDescription = "Posts with the most aura will surface here.";
  } else if (isLatest) {
    emptyTitle = "No Fleets yet.";
    emptyDescription = "The latest Fleets will appear here.";
  }
  if (activeNetworkInterests(network.settings.preferences).length) {
    emptyTitle = "No Fleets match this profile yet.";
    emptyDescription =
      "Try another profile or add interests in Network settings.";
  }

  if (availability === "empty" && !hasNextPage) {
    return (
      <div
        ref={feedRootRef}
        className="flex flex-col items-center justify-center gap-3 px-4 py-10 text-center"
      >
        <Image
          alt=""
          className="h-40 w-auto object-contain"
          draggable={false}
          height={1024}
          // This illustration IS the feed when there is nothing to show, so it
          // is the largest paint on an empty tab. Lazy-loading it makes the
          // empty state arrive after the copy beside it.
          loading="eager"
          src={noFeedImage}
          width={1536}
        />
        <p className="text-muted-foreground text-sm sm:text-base">
          {emptyTitle}
        </p>
        <p className="text-muted-foreground/70 text-xs sm:text-sm">
          {emptyDescription}
        </p>
      </div>
    );
  }

  if (!hasAnyPosts && sourceFailed) {
    return (
      <div ref={feedRootRef}>
        <FeedErrorState
          message="We couldn’t load your feed right now. Please try again in a moment."
          onRetry={retryFailedSources}
        />
        {manualContinuation}
      </div>
    );
  }

  const isFetchingNextPage =
    isFetchingNextCommunityPage ||
    isFetchingNextGlobalPage ||
    (useArchive && archive.isFetchingNextPage) ||
    (allowExternal && includeBluesky && external.isFetchingNextPage);
  const sourceFetching =
    (includesNativeSource(source) && (isFetching || isFetchingCommunity)) ||
    (allowExternal && includeBluesky && external.isFetching);
  const feedComplete =
    !hasNextPage &&
    !communityPending &&
    !initialSourceLoading &&
    !isFetchingNextPage &&
    !sourceFetching &&
    !sourceFailed &&
    !external.sourceDeferred;

  let nextSkeletonSource: FeedSource = "all";
  if (external.isFetchingNextPage) {
    nextSkeletonSource = source === "mastodon" ? "mastodon" : "bluesky";
  } else if (isFetchingNextGlobalPage) {
    nextSkeletonSource = source;
  }

  return (
    <div className="relative" ref={feedRootRef}>
      <FeedPullStatus state={headNotice.pullState} />
      {!excludePostId &&
      !communitySlug &&
      headNotice.unreadItems.length + worldFresh.length > 0 ? (
        <div className="pointer-events-none sticky top-3 z-20 -mb-10 flex justify-center">
          <NewContentPill
            authors={headNotice.unreadItems.map((post) => ({
              avatarUrl: post.user?.avatarUrl,
              id: post.userId,
              username: post.user?.username,
            }))}
            count={headNotice.unreadItems.length + worldFresh.length}
            noun="post"
            onClick={showNewPosts}
          />
        </div>
      ) : null}
      <InfiniteScrollContainer
        prefetchDistance={4800}
        onBottomReached={() => {
          if (
            feedComplete &&
            worldHasMore &&
            !offline &&
            !worldLoading &&
            !worldFailed
          ) {
            void moreWorld({ cancelRefetch: false });
          } else {
            handleBottomReached();
          }
        }}
      >
        {/* Community segment leads. `showCommunity={false}` because every post
            here already belongs to the community being read. */}
        {showCommunitySection ? (
          <FeedView
            key={hashKey(communityQueryKey)}
            cacheKey={communityQueryKey}
            observeCache={false}
            excludePostId={excludePostId}
            posts={leadPosts}
            showCommunity={false}
            sortBy="server"
          />
        ) : null}
        {/* The hand-off between the community and the platform. Only rendered
            when both segments actually have posts on screen. */}
        {showCommunitySection && visibleGlobalPosts.length > 0 ? (
          <h3 className="text-muted-foreground border-border/60 border-t px-4 pt-4 pb-2 text-xs font-semibold tracking-wide uppercase">
            More from asocialmedia
          </h3>
        ) : null}
        {hasAnyPosts ? (
          <FeedExplanationContext.Provider value={activeDiscoveryMode}>
            <FeedView
              key={
                hasGuestBootstrap
                  ? `guest:${source}`
                  : `${hashKey(queryKey)}:${source}`
              }
              worldStories={worldStories}
              showWorldTail={feedComplete}
              externalPosts={allowExternal ? externalPosts : []}
              groupUpdates
              deliveryMode={allowExternal ? activeDiscoveryMode : undefined}
              deliveryReady={!initialSourceLoading}
              readDeliveryStart={readDeliveryStart}
              source={source}
              cacheKey={queryKey}
              observeCache={false}
              excludeIds={communityIds}
              excludePostId={excludePostId}
              posts={visibleGlobalPosts}
              respectInterests={respectInterests}
              showEmpty={false}
              trending={isTrending}
              showCommunityReason={isTrending || isPersonalized}
              sortBy={isTrending || isPersonalized ? "server" : "newest"}
            />
          </FeedExplanationContext.Provider>
        ) : null}
        {archivePosts.length > 0 ? (
          <FeedView
            cacheKey={archiveKey}
            observeCache={false}
            posts={archivePosts}
            showEmpty={false}
            sortBy="newest"
            source="asm"
          />
        ) : null}
        {!offline && initialSourceLoading && !hasGuestBootstrap ? (
          <LoadMoreSkeleton
            count={1}
            source={
              externalInitialLoading && source === "all" ? "bluesky" : source
            }
          />
        ) : null}
        {!offline && isFetchingNextPage && !initialSourceLoading ? (
          <LoadMoreSkeleton
            count={hasAnyPosts ? 1 : 4}
            source={nextSkeletonSource}
          />
        ) : null}
        {!offline &&
        sourceFailed &&
        !sourceFetching &&
        (communityFailed ||
          (useArchive && archive.isError) ||
          (globalStatus === "error" && archivePosts.length === 0) ||
          (external.isError && externalPosts.length > 0) ||
          !includesNativeSource(source)) ? (
          <FeedErrorState
            compact
            message="Some posts couldn’t load. Your loaded posts are still here—please try again."
            onRetry={retryFailedSources}
          />
        ) : null}
        {!offline && !isFetchingNextPage && !initialSourceLoading
          ? manualContinuation
          : null}
        {feedComplete && worldHasMore && worldFailed && !offline ? (
          <div className="flex justify-center p-4">
            <Button
              variant="premium"
              disabled={worldLoading}
              onClick={() => {
                void moreWorld({ cancelRefetch: false });
              }}
            >
              Retry older stories
            </Button>
          </div>
        ) : null}
        {hasAnyPosts && feedComplete && !worldHasMore && !worldLoading ? (
          <FeedEnd />
        ) : null}
      </InfiniteScrollContainer>
    </div>
  );
}
