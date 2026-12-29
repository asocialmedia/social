"use client";

import type { HNStory as HnStoryType } from "@asm/aggregator/hackernews";
import type { PostData, PostsPage } from "@asm/db";
import { unavailablePostDetails } from "@asm/protocols/discovery";
import type { LibraryAvailability } from "@asm/protocols/discovery";
import { SIDEBAR_SWIPE_EDGE } from "@asm/ui/lib/sidebar-swipe";
import { Tabs, TabsContent, TabsList } from "@asm/ui/shadui/tabs";
import noBookmarksImage from "@assets/general/nonotibook.png";
import { useInfiniteQuery } from "@tanstack/react-query";
import { Bookmark } from "lucide-react";
import Image from "next/image";
import type React from "react";
import { useCallback, useRef, useState } from "react";

import BookmarksSidebar, {
  BookmarksDrawer,
} from "@/components/bookmarks/bookmarks-sidebar";
import { UnavailablePosts } from "@/components/bookmarks/unavailable-posts";
import { FeedView } from "@/components/home/feed-view";
import { AnimatedTabTrigger } from "@/components/home/feedview/animated-tab-trigger";
import { FeedPageHeader } from "@/components/layouts/feed-page-header";
import { FeedScrollbar } from "@/components/layouts/feed/feed-scrollbar";
import InfiniteScrollContainer from "@/components/layouts/feed/infinite-scroll-container";
import MobileBottomNav from "@/components/layouts/navigation/mobile/mobile-bottom-nav";
import SearchField from "@/components/layouts/navigation/search-field";
import FeedViewSkeleton from "@/components/layouts/skeletons/feed-view-skeleton";
import LoadMoreSkeleton from "@/components/layouts/skeletons/load-more-skeleton";
import { useWorldBookmarks } from "@/components/world/bookmarks";
import { WorldCard } from "@/components/world/world-card";
import { useFeedSwipeNavigation } from "@/hooks/feed/use-feed-swipe-navigation";
import { useBookmarkCount } from "@/hooks/posts/use-bookmark-count";
import kyInstance from "@/lib/ky";
import { FEED_QUERY_BEHAVIOR } from "@/lib/posts/feed-cache";
import { fromHackerNews } from "@/lib/world/stories";

import BookmarkedGusts from "./bookmarked-gusts";

interface HnBookmarksResponse {
  nextCursor: string | null;
  stories: HnStoryType[];
}

interface BookmarksProps {
  gustBookmarkCount: number;
  hnBookmarkCount: number;
  postBookmarkCount: number;
  viewerId: string;
}

// Swipe order mirrors the rendered tab strip order.
const TAB_ORDER = ["posts", "gusts", "world", "amplify"];

function BookmarkBadge({ count }: { count: number }) {
  return (
    <span className="chip-3d text-muted-foreground inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full! px-1 text-[10px] font-semibold tabular-nums">
      <span className="sr-only">{count} bookmarked</span>
      <span aria-hidden>{count > 99 ? "99+" : count}</span>
    </span>
  );
}
function FleetsTabBody({
  amplified,
  isFetchingNext,
  onBottomReached,
  posts,
  status,
  viewer,
}: {
  amplified: boolean;
  viewer: string;
  isFetchingNext: boolean;
  onBottomReached: () => void;
  posts: PostData[];
  status: "error" | "pending" | "success";
}) {
  if (status === "pending") {
    return <FeedViewSkeleton />;
  }
  if (status === "error") {
    return (
      <p className="text-destructive px-4 py-8 text-center">
        {amplified
          ? "Couldn’t load amplified posts."
          : "An error occurred while loading bookmarked fleets."}
      </p>
    );
  }
  if (posts.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 px-4 py-16 text-center">
        <Image
          alt=""
          className="h-40 w-auto object-contain"
          draggable={false}
          height={1024}
          src={noBookmarksImage}
          width={1536}
        />
        <p className="font-medium">
          {amplified
            ? "No amplified posts yet."
            : "You don’t have any bookmarks yet."}
        </p>
        <p className="text-muted-foreground text-sm">
          {amplified
            ? "Posts you amplify on ASM and Bluesky will appear here."
            : "Bookmark fleets to read them later."}
        </p>
      </div>
    );
  }
  return (
    <InfiniteScrollContainer onBottomReached={onBottomReached}>
      <FeedView
        cacheKey={["post-feed", amplified ? "amplified" : "bookmarks", viewer]}
        posts={posts}
        sortBy="server"
      />
      {isFetchingNext ? <LoadMoreSkeleton /> : null}
    </InfiniteScrollContainer>
  );
}

function WorldTabBody({
  isFetchingNext,
  onBottomReached,
  status,
  stories,
}: {
  isFetchingNext: boolean;
  onBottomReached: () => void;
  status: "error" | "pending" | "success";
  stories: HnStoryType[];
}) {
  const world = useWorldBookmarks();
  if (world.isPending) {
    return <FeedViewSkeleton />;
  }
  if (world.isError) {
    return (
      <p className="text-destructive px-4 py-8 text-center">
        An error occurred while loading World bookmarks.
      </p>
    );
  }
  if (!world.data.length && stories.length === 0 && status === "success") {
    return (
      <div className="flex flex-col items-center justify-center gap-3 px-4 py-16 text-center">
        <Image
          alt=""
          className="h-40 w-auto object-contain"
          draggable={false}
          height={1024}
          src={noBookmarksImage}
          width={1536}
        />
        <p className="font-medium">No bookmarked World stories.</p>
        <p className="text-muted-foreground text-sm">
          Bookmark World stories to read them later.
        </p>
      </div>
    );
  }
  return (
    <InfiniteScrollContainer onBottomReached={onBottomReached}>
      <div className="flex flex-col">
        <div className="grid gap-4 p-3">
          {world.data.map((story) => (
            <WorldCard key={story.key} story={story} saved />
          ))}
          {status === "pending" && <FeedViewSkeleton />}
          {status === "error" && <p>Couldn’t load Hacker News bookmarks.</p>}
          {stories.map((story) => (
            <WorldCard key={story.id} story={fromHackerNews(story)} saved />
          ))}
        </div>
      </div>
      {isFetchingNext ? <LoadMoreSkeleton /> : null}
    </InfiniteScrollContainer>
  );
}

const Bookmarks: React.FC<BookmarksProps> = ({
  gustBookmarkCount,
  hnBookmarkCount,
  postBookmarkCount,
  viewerId,
}) => {
  const feedScrollRef = useRef<HTMLDivElement>(null);

  const [activeTab, setActiveTab] = useState("posts");

  // Mobile swipes drag the tab strip like a carousel (same mechanism as the
  // home feed).
  const handleSwipeNavigate = useCallback(
    (direction: -1 | 1) => {
      const nextIndex = TAB_ORDER.indexOf(activeTab) + direction;
      if (nextIndex >= 0 && nextIndex < TAB_ORDER.length) {
        setActiveTab(TAB_ORDER[nextIndex]);
      }
    },
    [activeTab]
  );
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  useFeedSwipeNavigation(feedScrollRef, handleSwipeNavigate, {
    reservedRightEdge: SIDEBAR_SWIPE_EDGE,
  });

  // Server props seed the cache; optimistic bookmark toggles + invalidation
  // keep the tab badges and sidebar tiles live without a reload.
  const { data: liveCounts } = useBookmarkCount({
    gustCount: gustBookmarkCount,
    hnCount: hnBookmarkCount,
    postCount: postBookmarkCount,
    totalCount: postBookmarkCount + hnBookmarkCount,
  });
  const amplified = activeTab === "amplify";
  const postsTabCount = liveCounts?.postCount ?? postBookmarkCount;
  const gustTabCount = liveCounts?.gustCount ?? gustBookmarkCount;
  const hnTabCount = liveCounts?.hnCount ?? hnBookmarkCount;

  const {
    data: postsData,
    refetch: retryPosts,
    fetchNextPage: fetchNextPosts,
    hasNextPage: hasNextPosts,
    isFetching: isFetchingPosts,
    isFetchingNextPage: isFetchingNextPosts,
    status: postsStatus,
  } = useInfiniteQuery({
    ...FEED_QUERY_BEHAVIOR,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam }: { pageParam: string | null }) => {
      const response = await kyInstance
        .get(amplified ? "/api/posts/liked" : "/api/posts/bookmarked", {
          searchParams: {
            federated: "1",
            ...(pageParam ? { cursor: pageParam } : {}),
          },
        })
        .json<PostsPage & LibraryAvailability>();
      return response;
    },
    queryKey: ["post-feed", amplified ? "amplified" : "bookmarks", viewerId],
    staleTime: amplified ? 0 : 30_000,
  });

  const {
    data: hnData,
    fetchNextPage: fetchNextHn,
    hasNextPage: hasNextHn,
    isFetching: isFetchingHn,
    isFetchingNextPage: isFetchingNextHn,
    status: hnStatus,
  } = useInfiniteQuery({
    enabled: activeTab === "world",
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam }: { pageParam: string | null }) => {
      const response = await fetch(
        `/api/hackernews/bookmarked${pageParam ? `?cursor=${pageParam}` : ""}`
      );
      if (!response.ok) {
        throw new Error("Failed to fetch HN bookmarks");
      }
      return (await response.json()) as HnBookmarksResponse;
    },
    queryKey: ["hn-bookmarks", viewerId],
    refetchOnWindowFocus: false,
    staleTime: 30_000,
  });

  const unavailable = unavailablePostDetails(postsData?.pages[0]);
  const posts = (postsData?.pages.flatMap((page) => page.posts) || []).filter(
    Boolean
  );
  const hnStories =
    (hnData?.pages.flatMap((page) => page.stories) || []).filter(Boolean) || [];

  const handleBottomReachedPosts = useCallback(() => {
    if (hasNextPosts && !isFetchingPosts) {
      fetchNextPosts();
    }
  }, [fetchNextPosts, hasNextPosts, isFetchingPosts]);

  const handleBottomReachedHn = useCallback(() => {
    if (hasNextHn && !isFetchingHn) {
      fetchNextHn();
    }
  }, [fetchNextHn, hasNextHn, isFetchingHn]);

  const sidebarCounts = {
    gustBookmarkCount: gustTabCount,
    hnBookmarkCount: hnTabCount,
    postBookmarkCount: postsTabCount,
  };
  if (!viewerId) {
    return null;
  }

  return (
    <div
      ref={setHost}
      data-sidebar-reveal=""
      className="bg-background relative isolate flex min-h-0 min-w-0 flex-1 overflow-hidden xl:contents"
    >
      <div
        data-sidebar-page=""
        className="border-border/60 mx-auto flex min-w-0 flex-1 flex-col bg-[hsl(var(--background-alt))] sm:border-x lg:max-w-5xl"
      >
        <Tabs
          className="flex min-h-0 flex-1 flex-col"
          onValueChange={setActiveTab}
          value={activeTab}
        >
          <div className="z-20 shrink-0 bg-[hsl(var(--background-alt))] pt-2">
            <FeedPageHeader
              icon={Bookmark}
              title="Bookmarks"
              action={
                <BookmarksDrawer
                  host={host}
                  {...sidebarCounts}
                  activeTab={activeTab}
                  onSelect={setActiveTab}
                />
              }
            />
            <div className="border-border/60 relative flex items-center border-b py-1.5">
              <TabsList
                data-sidebar-scroll-x=""
                className="hide-native-scrollbar flex h-full min-w-0 flex-1 items-center justify-start gap-0 overflow-x-auto bg-transparent p-0 max-md:[&>button]:flex-auto max-md:[&>button]:px-1.5!"
              >
                <AnimatedTabTrigger
                  active={activeTab === "posts"}
                  layoutId="bookmarks-tab-indicator"
                  value="posts"
                >
                  <span className="whitespace-nowrap">Fleets</span>
                  {postsTabCount > 0 ? (
                    <BookmarkBadge count={postsTabCount} />
                  ) : null}
                </AnimatedTabTrigger>
                <AnimatedTabTrigger
                  active={activeTab === "gusts"}
                  layoutId="bookmarks-tab-indicator"
                  value="gusts"
                >
                  <span className="whitespace-nowrap">Gusts</span>
                  {gustTabCount > 0 ? (
                    <BookmarkBadge count={gustTabCount} />
                  ) : null}
                </AnimatedTabTrigger>
                <AnimatedTabTrigger
                  active={activeTab === "world"}
                  layoutId="bookmarks-tab-indicator"
                  value="world"
                >
                  <span className="whitespace-nowrap">World</span>
                  {hnTabCount > 0 ? <BookmarkBadge count={hnTabCount} /> : null}
                </AnimatedTabTrigger>
                <AnimatedTabTrigger
                  active={activeTab === "amplify"}
                  layoutId="bookmarks-tab-indicator"
                  value="amplify"
                >
                  <span className="whitespace-nowrap">Amplify</span>
                </AnimatedTabTrigger>
              </TabsList>
              {/* xl:hidden: the bookmarks sidebar owns the search bar from xl
                  up; this header copy serves the md-xl gap. */}
              <div className="ml-auto hidden min-w-0 items-center gap-2 pr-1.5 md:flex xl:hidden">
                <div className="w-full max-w-[24rem] xl:max-w-md">
                  <SearchField />
                </div>
              </div>
            </div>
          </div>

          <div className="relative min-h-0 flex-1">
            <div
              className="hide-native-scrollbar h-full touch-pan-y overflow-x-hidden overflow-y-auto"
              ref={feedScrollRef}
            >
              <TabsContent
                key={amplified ? "amplify" : "posts"}
                className="mt-0 pb-12"
                value={amplified ? "amplify" : "posts"}
              >
                {unavailable && (
                  <UnavailablePosts
                    key={unavailable.message}
                    notice={unavailable}
                    retrying={isFetchingPosts}
                    onRetry={() => retryPosts()}
                  />
                )}
                {(!unavailable || posts.length > 0) && (
                  <FleetsTabBody
                    amplified={amplified}
                    isFetchingNext={isFetchingNextPosts}
                    onBottomReached={handleBottomReachedPosts}
                    posts={posts}
                    status={postsStatus}
                    viewer={viewerId}
                  />
                )}
              </TabsContent>

              <TabsContent className="mt-0 pb-12" value="gusts">
                <BookmarkedGusts viewerId={viewerId} />
              </TabsContent>

              <TabsContent className="mt-0 pb-12" value="world">
                <WorldTabBody
                  isFetchingNext={isFetchingNextHn}
                  onBottomReached={handleBottomReachedHn}
                  status={hnStatus}
                  stories={hnStories}
                />
              </TabsContent>
            </div>
            <FeedScrollbar containerRef={feedScrollRef} />
          </div>
        </Tabs>
        <MobileBottomNav />
      </div>
      <BookmarksSidebar {...sidebarCounts} />
    </div>
  );
};

export default Bookmarks;
