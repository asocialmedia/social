"use client";

import { readWorldPage, uniqueArticles } from "@asm/ui/lib/world-stories";
import { Separator } from "@asm/ui/shadui/separator";
import { Tabs, TabsList } from "@asm/ui/shadui/tabs";
import { useInfiniteQuery } from "@tanstack/react-query";
import { Search } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { memo, useMemo, useCallback, useEffect, useRef, useState } from "react";

import { useSession } from "@/app/(main)/session-provider";
import { AnimatedTabTrigger } from "@/components/home/feedview/animated-tab-trigger";
import { FeedScrollbar } from "@/components/layouts/feed/feed-scrollbar";
import InfiniteScrollContainer from "@/components/layouts/feed/infinite-scroll-container";
import MobileBottomNav from "@/components/layouts/navigation/mobile/mobile-bottom-nav";
import FeedViewSkeleton from "@/components/layouts/skeletons/feed-view-skeleton";
import PostHistoryCard from "@/components/posts/views/post-history-card";
import { useWorldBookmarkKeys } from "@/components/world/bookmarks";
import { useWorldUpdates } from "@/components/world/use-world-updates";
import { WorldCard } from "@/components/world/world-card";
import { WorldSearch, WorldSortMenu } from "@/components/world/world-controls";
import {
  WorldSidebar,
  WorldSidebarSkeleton,
} from "@/components/world/world-sidebar";
import { useFeedSwipeNavigation } from "@/hooks/feed/use-feed-swipe-navigation";
import { useNetworkSettings } from "@/hooks/feed/use-network-settings";
import { useHnBookmarkStates } from "@/hooks/posts/use-hn-bookmark-states";
import kyInstance from "@/lib/ky";
import type { WorldSort } from "@/lib/world/filters";
import { outlets, sources } from "@/lib/world/stories";
import type { WorldStory } from "@/lib/world/stories";

const tabs = ["all", ...sources] as const;

const Stories = memo(
  ({
    stories,
    more,
    load,
    onOpen,
  }: {
    stories: WorldStory[];
    more: boolean;
    load: () => void;
    onOpen: (story: WorldStory) => void;
  }) => {
    const { user } = useSession();

    const saved = useWorldBookmarkKeys();
    const savedKeys = new Set(saved.data);
    const hn = useHnBookmarkStates(
      user ? stories.flatMap((story) => (story.hnId ? [story.hnId] : [])) : []
    );
    function isSaved(story: WorldStory) {
      if (!user) {
        return false;
      }
      if (story.hnId) {
        return hn.data && Boolean(hn.data[story.hnId]);
      }
      return saved.data && savedKeys.has(story.key);
    }
    return (
      <InfiniteScrollContainer
        className="pb-28"
        paused={!more}
        onBottomReached={load}
      >
        {saved.isError || hn.isError ? (
          <p role="alert">
            Couldn’t load bookmark status.{" "}
            <button
              className="underline"
              onClick={() => {
                void saved.refetch();
                void hn.refetch();
              }}
              type="button"
            >
              Retry
            </button>
          </p>
        ) : null}
        {stories.length === 0 && (
          <p className="text-muted-foreground p-8 text-center">
            No stories available right now.
          </p>
        )}
        {stories.map((story) => (
          <div
            className="flex flex-col [contain-intrinsic-block-size:auto_500px] [content-visibility:auto]"
            key={story.key}
          >
            <WorldCard
              onOpen={onOpen}
              story={story}
              saved={isSaved(story)}
              joined
            />
            <Separator className="bg-border/60" />
          </div>
        ))}
      </InfiniteScrollContainer>
    );
  }
);

Stories.displayName = "Stories";

export default function ClientWorld() {
  const { user } = useSession();
  const network = useNetworkSettings();
  const openStory = useCallback(({ key }: WorldStory) => {
    void fetch(`/api/world?open=${key}`, {
      method: "POST",
      keepalive: true,
    }).catch(() => null);
  }, []);
  const [sort, setSort] = useState<WorldSort>("Mixed");
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [mobileSearch, setMobileSearch] = useState(false);
  const router = useRouter();
  const params = useSearchParams();
  const selected = tabs.find((tab) => tab === params.get("source")) ?? "all";
  const scroll = useRef<HTMLDivElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const select = useCallback(
    (tab: string) => {
      router.push(tab === "all" ? "/world" : `/world?source=${tab}`, {
        scroll: false,
      });
    },
    [router]
  );
  function changeSearch(value: string) {
    if (!query.trim() && value.trim() && selected !== "all") {
      select("all");
    }
    setQuery(value);
  }
  useEffect(() => {
    const timer = setTimeout(
      () => {
        scroll.current?.scrollTo({ top: 0 });
        setSearch(query.trim());
      },
      query.trim() ? 200 : 0
    );
    return () => clearTimeout(timer);
  }, [query]);
  useFeedSwipeNavigation(
    scroll,
    useCallback(
      (direction: -1 | 1) => {
        const next = tabs[tabs.indexOf(selected) + direction];
        if (next) {
          select(next);
        }
      },
      [selected, select]
    )
  );
  useEffect(() => {
    scroll.current?.scrollTo({ top: 0 });
    strip.current
      ?.querySelector(`[data-source-tab="${selected}"]`)
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [selected]);

  const queryKey = [
    "world-feed",
    user?.id,
    network.scope,
    selected,
    sort,
    search,
  ];
  const updates = useWorldUpdates(
    true,
    user?.id ?? "",
    queryKey,
    new URLSearchParams({ source: selected, sort, q: search }).toString()
  );
  const feed = useInfiniteQuery({
    queryKey,
    initialPageParam: "",
    queryFn: ({ pageParam, signal }) =>
      readWorldPage(
        (cursor) =>
          kyInstance.get("/api/world/page", {
            signal,
            retry: 0,
            throwHttpErrors: false,
            searchParams: {
              source: selected,
              sort,
              q: search,
              ...(cursor ? { cursor } : {}),
            },
          }),
        pageParam
      ),
    getNextPageParam: (page, _pages, _last, used) =>
      page.nextCursor && !used.includes(page.nextCursor)
        ? page.nextCursor
        : undefined,
    staleTime: 300_000,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const first = feed.data?.pages[0];
  const visible = useMemo(
    () =>
      uniqueArticles(feed.data?.pages.flatMap((page) => page.stories) ?? []),
    [feed.data]
  );
  const total = first?.total ?? 0;
  return (
    <>
      <div className="border-border/60 mx-auto flex min-w-0 flex-1 flex-col bg-[hsl(var(--background-alt))] sm:border-x lg:max-w-5xl">
        <Tabs
          className="flex min-h-0 flex-1 flex-col"
          onValueChange={select}
          value={selected}
        >
          <div className="border-border/60 flex min-w-0 shrink-0 items-center border-b">
            <div
              ref={strip}
              className="hide-native-scrollbar min-w-0 flex-1 overflow-x-auto"
            >
              <TabsList
                aria-label="World sources"
                className="flex h-auto w-max items-center gap-0 bg-transparent p-0"
              >
                {tabs.map((tab) => (
                  <AnimatedTabTrigger
                    className="focus-visible:bg-muted! focus-visible:text-foreground! focus:outline-none focus-visible:ring-0 focus-visible:ring-offset-0 focus-visible:outline-none"
                    data-source-tab={tab}
                    active={selected === tab}
                    key={tab}
                    layoutId="world-source"
                    value={tab}
                  >
                    {tab === "all" ? "All" : outlets[tab]}
                  </AnimatedTabTrigger>
                ))}
              </TabsList>
            </div>
            <button
              type="button"
              aria-label="Toggle World search"
              aria-expanded={mobileSearch || Boolean(query)}
              className="grid size-11 shrink-0 place-items-center xl:hidden"
              onClick={() => {
                if (mobileSearch || query) {
                  changeSearch("");
                  setMobileSearch(false);
                } else {
                  setMobileSearch(true);
                }
              }}
            >
              <Search className="size-4" />
            </button>
            <WorldSortMenu
              sort={sort}
              onSort={(next) => {
                scroll.current?.scrollTo({ top: 0 });
                setSort(next);
              }}
            />
          </div>
          {(mobileSearch || query) && (
            <div className="border-border/60 border-b p-2 xl:hidden">
              <WorldSearch query={query} onSearch={changeSearch} />
            </div>
          )}
          <div className="relative min-h-0 flex-1">
            {updates.fresh.length > 0 && (
              <button
                type="button"
                className="rail-3d-btn absolute top-3 left-1/2 z-20 -translate-x-1/2 rounded-full px-3 py-1.5 text-sm"
                onClick={() => {
                  updates.accept();
                  scroll.current?.scrollTo({ top: 0 });
                }}
              >
                ↑ Show new stories
              </button>
            )}
            <div
              className="hide-native-scrollbar h-full touch-pan-y overflow-x-hidden overflow-y-auto"
              ref={scroll}
            >
              {feed.isPending && <FeedViewSkeleton />}
              {feed.isError && !feed.data && (
                <p className="p-6 text-center" role="alert">
                  Couldn’t refresh World.{" "}
                  <button
                    className="underline"
                    onClick={() => feed.refetch()}
                    type="button"
                  >
                    Try again
                  </button>
                </p>
              )}
              {feed.data && search && (
                <output className="text-muted-foreground border-border/60 block border-b px-4 py-3 text-sm wrap-anywhere">
                  {total} {total === 1 ? "result" : "results"} for “{search}” in{" "}
                  {selected === "all" ? "all outlets" : outlets[selected]}
                </output>
              )}
              {feed.data && search && !visible.length ? (
                <div className="p-6 text-center">
                  <button
                    className="btn-3d-gray px-3 py-2 text-sm"
                    type="button"
                    onClick={() => changeSearch("")}
                  >
                    Clear search
                  </button>
                </div>
              ) : (
                feed.data && (
                  <Stories
                    onOpen={openStory}
                    key={JSON.stringify([selected, sort, search])}
                    stories={visible}
                    more={feed.hasNextPage && !feed.isFetching && !feed.isError}
                    load={() => {
                      void feed.fetchNextPage({ cancelRefetch: false });
                    }}
                  />
                )
              )}
              {feed.isFetchingNextPage && (
                <p className="p-3 text-center text-sm">Loading more stories…</p>
              )}
              {feed.isFetchNextPageError && (
                <button
                  type="button"
                  className="btn-3d-gray mx-auto mb-24 block p-3"
                  onClick={() => feed.refetch()}
                >
                  Refresh stories
                </button>
              )}
            </div>
            <FeedScrollbar containerRef={scroll} />
          </div>
        </Tabs>
      </div>
      <aside className="border-border/60 hidden h-screen w-72 shrink-0 flex-col gap-4 overflow-y-auto border-l p-3 xl:flex">
        <WorldSearch query={query} onSearch={changeSearch} />
        {feed.data ? (
          <WorldSidebar
            updated={feed.dataUpdatedAt}
            selected={selected}
            stories={visible}
            overview={first?.overview}
            opens={first?.opens ?? {}}
            onOpen={openStory}
          />
        ) : (
          !feed.isError && <WorldSidebarSkeleton />
        )}
        {user && <PostHistoryCard mediaQuery="(min-width: 80rem)" />}
      </aside>
      <MobileBottomNav />
    </>
  );
}
