"use client";

import type { PostsPage } from "@asm/db";
import {
  communityFeedSearchParams,
  communityPostFilterCount,
  readCommunityFeedSelection,
} from "@asm/db/communities";
import type { CommunityFeedSelection } from "@asm/db/communities";
import { Button } from "@asm/ui/shadui/button";
import { Tabs, TabsContent, TabsList } from "@asm/ui/shadui/tabs";
import errorImage from "@assets/general/error.png";
import { useInfiniteQuery } from "@tanstack/react-query";
import type { InfiniteData } from "@tanstack/react-query";
import { Clock, TrendingUp } from "lucide-react";
import { usePathname, useSearchParams } from "next/navigation";
import type React from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { FeedView } from "@/components/home/feed-view";
import { AnimatedTabTrigger } from "@/components/home/feedview/animated-tab-trigger";
import FeedEnd from "@/components/home/feedview/feed-end";
import InfiniteScrollContainer from "@/components/layouts/feed/infinite-scroll-container";
import FeedViewSkeleton from "@/components/layouts/skeletons/feed-view-skeleton";
import LoadMoreSkeleton from "@/components/layouts/skeletons/load-more-skeleton";
import EmptyFeedState from "@/components/profile/empty-feed-state";
import { useHideOnScroll } from "@/hooks/use-hide-on-scroll";
import { useSession } from "@/lib/auth/session-context";
import kyInstance from "@/lib/ky";
import { FEED_QUERY_BEHAVIOR } from "@/lib/posts/feed-cache";
import { cn } from "@/lib/utils";

import CommunityPostFilters, {
  CommunityPostFilterSummary,
  CommunityPostSearchBar,
  formatCombinedSearch,
  parseCombinedSearch,
} from "./community-post-filters";

// The community's own feed. Native posts only, sorted by new or top. Reuses
// the global FeedView so the card, media, voting and comments behave exactly
// as they do everywhere else.
export interface CommunityFeedSeed {
  page: PostsPage;
  userId: string;
  filters: string;
}

export default function CommunityFeed({
  initial,
  slug,
  scrollRef,
}: {
  initial?: CommunityFeedSeed;
  slug: string;
  scrollRef: React.RefObject<HTMLDivElement | null>;
}) {
  const viewerId = useSession().user?.id ?? "";
  const scrollHidden = useHideOnScroll(scrollRef, 2);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [toolbarFocused, setToolbarFocused] = useState(false);
  const toolbarHidden = scrollHidden && !filtersOpen && !toolbarFocused;
  const searchParams = useSearchParams();
  const pathname = usePathname();
  const selection = readCommunityFeedSelection(searchParams);
  const { sort } = selection;
  const urlSearch = formatCombinedSearch(selection.query, selection.author);
  const [draftSearch, setDraftSearch] = useState<{
    source: string;
    value: string;
  } | null>(null);
  const searchText =
    draftSearch && draftSearch.source === urlSearch
      ? draftSearch.value
      : urlSearch;
  const setSearchText = (value: string) =>
    setDraftSearch({ source: urlSearch, value });
  const filterParams = communityFeedSearchParams(selection).toString();
  const filtered = communityPostFilterCount(selection) > 0;
  const previousSelection = useRef(`${slug}:${filterParams}`);

  const queryKey = useMemo(
    () => ["community-feed", slug, sort, filterParams, viewerId],
    [slug, sort, filterParams, viewerId]
  );
  const updateSelection = useCallback(
    (next: CommunityFeedSelection) => {
      const params = communityFeedSearchParams(next, searchParams.toString());
      const target = `${pathname}${params.size ? `?${params}` : ""}`;
      if (target !== `${window.location.pathname}${window.location.search}`) {
        window.history.pushState(null, "", target);
      }
    },
    [pathname, searchParams]
  );
  useEffect(() => {
    const selectionKey = `${slug}:${filterParams}`;
    if (previousSelection.current === selectionKey) {
      return;
    }
    previousSelection.current = selectionKey;
    const viewport = scrollRef.current;
    viewport?.scrollTo({ behavior: "instant", top: 0 });
  }, [filterParams, slug, scrollRef]);

  const {
    data,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
    refetch,
    status,
  } = useInfiniteQuery<
    PostsPage,
    Error,
    InfiniteData<PostsPage, string | null>,
    string[],
    string | null
  >({
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    initialPageParam: null as string | null,
    initialData:
      initial?.userId === viewerId && initial.filters === filterParams
        ? { pages: [initial.page], pageParams: [null] }
        : undefined,
    queryFn: ({
      pageParam,
      signal,
    }: {
      pageParam: string | null;
      signal: AbortSignal;
    }) =>
      kyInstance
        .get(`/api/communities/${slug}/posts`, {
          searchParams: {
            ...Object.fromEntries(new URLSearchParams(filterParams)),
            ...(pageParam ? { cursor: pageParam } : {}),
          },
          signal,
        })
        .json<PostsPage>(),
    queryKey,
    ...FEED_QUERY_BEHAVIOR,
  });

  const posts = useMemo(
    () => data?.pages.flatMap((page) => page.posts) || [],
    [data?.pages]
  );

  const handleSortChange = (value: string) =>
    updateSelection({ ...selection, sort: value === "top" ? "top" : "new" });
  const handleSearchSubmit = () => {
    const parsed = parseCombinedSearch(searchText);
    setDraftSearch(null);
    updateSelection(
      readCommunityFeedSelection(
        new URLSearchParams({
          ...selection,
          author: parsed.author,
          q: parsed.query,
        })
      )
    );
  };
  const handleSearchClear = () => {
    setDraftSearch(null);
    if (selection.author || selection.query) {
      updateSelection({ ...selection, author: "", query: "" });
    }
  };

  let body: React.ReactNode;
  if (status === "pending") {
    body = <FeedViewSkeleton source="asm" />;
  } else if (status === "error") {
    body = (
      <EmptyFeedState
        action={
          <Button
            className="h-8 gap-1.5 px-3.5! py-0! text-xs!"
            onClick={() => refetch()}
            variant="premium"
          >
            Try again
          </Button>
        }
        description="Something went wrong loading this community's posts."
        image={errorImage}
        title="Couldn't load posts"
      />
    );
  } else if (posts.length === 0) {
    body = (
      <EmptyFeedState
        description={
          filtered
            ? "Try a different combination or clear your filters."
            : "Be the first to post here."
        }
        title={filtered ? "No posts match these filters" : "No posts yet"}
        action={
          filtered ? (
            <Button
              variant="premium-neutral"
              className="min-h-11"
              onClick={() =>
                updateSelection({
                  ...readCommunityFeedSelection(new URLSearchParams()),
                  sort,
                })
              }
            >
              Clear filters
            </Button>
          ) : undefined
        }
      />
    );
  } else {
    body = (
      <InfiniteScrollContainer
        onBottomReached={() =>
          hasNextPage && !isFetchingNextPage && fetchNextPage()
        }
      >
        {/* Every post here belongs to this community, so the per-post a/<slug>
            attribution is suppressed; it only earns its place outside the
            community, on the global/ranked feeds. */}
        <FeedView
          cacheKey={queryKey}
          posts={posts}
          showCommunity={false}
          sortBy="server"
        />
        {isFetchingNextPage ? <LoadMoreSkeleton source="asm" /> : null}
        {hasNextPage ? null : <FeedEnd />}
      </InfiniteScrollContainer>
    );
  }

  return (
    <Tabs
      className="flex min-h-[calc(100%_-_3rem)] flex-col"
      onValueChange={handleSortChange}
      value={sort}
    >
      <div className="pointer-events-none sticky top-12 z-30 shrink-0 overflow-hidden">
        <div
          aria-hidden={toolbarHidden || undefined}
          inert={toolbarHidden || undefined}
          className={cn(
            "bg-background transition-transform duration-200 ease-out motion-reduce:transition-none",
            toolbarHidden
              ? "pointer-events-none -translate-y-full"
              : "pointer-events-auto translate-y-0"
          )}
          onFocusCapture={() => setToolbarFocused(true)}
          onBlurCapture={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) {
              setToolbarFocused(false);
            }
          }}
        >
          <div className="border-border/60 flex items-center justify-between gap-3 border-b xl:pr-3">
            <TabsList className="flex h-full shrink-0 items-center gap-0 bg-transparent p-0 max-xl:flex-1">
              <AnimatedTabTrigger
                active={sort === "new"}
                className="max-xl:flex-1 max-xl:data-[state=active]:px-3"
                layoutId={`community-tab-${slug}`}
                value="new"
              >
                <Clock
                  className={cn(
                    "size-4 xl:hidden",
                    sort === "new" && "text-primary"
                  )}
                  aria-hidden
                />{" "}
                New
              </AnimatedTabTrigger>
              <AnimatedTabTrigger
                active={sort === "top"}
                className="max-xl:flex-1 max-xl:data-[state=active]:px-3"
                layoutId={`community-tab-${slug}`}
                value="top"
              >
                <TrendingUp
                  className={cn(
                    "size-4 xl:hidden",
                    sort === "top" && "text-primary"
                  )}
                  aria-hidden
                />{" "}
                Top
              </AnimatedTabTrigger>
            </TabsList>
            <div className="hidden min-w-0 flex-1 items-center justify-end gap-2 xl:flex">
              <form
                className="hidden min-w-0 flex-1 justify-end md:flex"
                onSubmit={(event) => {
                  event.preventDefault();
                  handleSearchSubmit();
                }}
              >
                <CommunityPostSearchBar
                  id={`community-search-${slug}`}
                  className="max-w-[20rem]"
                  value={searchText}
                  onChange={setSearchText}
                  onClear={handleSearchClear}
                />
              </form>
              <CommunityPostFilters
                onOpenChange={setFiltersOpen}
                onSearchTextChange={setSearchText}
                searchText={searchText}
                selection={selection}
                onChange={updateSelection}
              />
            </div>
          </div>
          <CommunityPostFilterSummary
            selection={selection}
            onChange={updateSelection}
          />
        </div>
      </div>

      <TabsContent className="relative isolate z-0 mt-0" value="new">
        {body}
      </TabsContent>
      <TabsContent className="relative isolate z-0 mt-0" value="top">
        {body}
      </TabsContent>
    </Tabs>
  );
}
