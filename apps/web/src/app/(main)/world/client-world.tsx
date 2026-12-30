"use client";

import { SIDEBAR_SWIPE_EDGE } from "@asm/ui/lib/sidebar-swipe";
import {
  worldBrowseParams,
  worldUpdatePreview,
} from "@asm/ui/lib/world-feed-client";
import {
  categoryOfOutlet,
  outletsInCategory,
  uniqueArticles,
  worldCategories,
} from "@asm/ui/lib/world-stories";
import type { WorldCategory } from "@asm/ui/lib/world-stories";
import { Separator } from "@asm/ui/shadui/separator";
import {
  Sheet,
  SheetTrigger,
  SheetClose,
  SheetTitle,
} from "@asm/ui/shadui/sheet";
import { Tabs, TabsList } from "@asm/ui/shadui/tabs";
import { useInfiniteQuery } from "@tanstack/react-query";
import { ArrowUp, LayoutGrid, Search, X, PanelRight } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { memo, useMemo, useCallback, useEffect, useRef, useState } from "react";

import { useSession } from "@/app/(main)/session-provider";
import { FeedPullStatus } from "@/components/feeds/feed-pull-status";
import { AnimatedTabTrigger } from "@/components/home/feedview/animated-tab-trigger";
import InfiniteScrollContainer from "@/components/layouts/feed/infinite-scroll-container";
import MobileBottomNav from "@/components/layouts/navigation/mobile/mobile-bottom-nav";
import MobileTopBar from "@/components/layouts/navigation/mobile/mobile-top-bar";
import SidebarRevealContent from "@/components/layouts/navigation/sidebar-reveal-content";
import { CollapsibleTopBar } from "@/components/layouts/shell/collapsible-top-bar";
import FeedViewSkeleton from "@/components/layouts/skeletons/feed-view-skeleton";
import PostHistoryCard from "@/components/posts/views/post-history-card";
import { useWorldBookmarkKeys } from "@/components/world/bookmarks";
import {
  useOutletPrefs,
  writeOutletPrefs,
} from "@/components/world/outlet-prefs";
import { useWorldUpdates } from "@/components/world/use-world-updates";
import { worldBrowseOptions } from "@/components/world/world-browse";
import { OutletMark, WorldCard } from "@/components/world/world-card";
import { WorldSearch, WorldSortMenu } from "@/components/world/world-controls";
import {
  WorldSidebar,
  WorldSidebarSkeleton,
} from "@/components/world/world-sidebar";
import { bindFeedPull } from "@/hooks/feed/bind-feed-pull";
import type { FeedPullState } from "@/hooks/feed/bind-feed-pull";
import { useFeedSwipeNavigation } from "@/hooks/feed/use-feed-swipe-navigation";
import { useNetworkSettings } from "@/hooks/feed/use-network-settings";
import { useHnBookmarkStates } from "@/hooks/posts/use-hn-bookmark-states";
import { useHideOnScroll } from "@/hooks/use-hide-on-scroll";
import { useIsHydrated } from "@/hooks/use-is-hydrated";
import { useMediaQuery } from "@/hooks/use-media-query";
import { useSidebarSwipe } from "@/hooks/use-sidebar-swipe";
import type { WorldSort } from "@/lib/world/filters";
import { outlets, sources } from "@/lib/world/stories";
import type { Outlet, WorldStory } from "@/lib/world/stories";

const tabs = ["all", ...sources] as const;

const StoryCard = memo(WorldCard);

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
        {stories.map((story, index) => (
          <div className="flex flex-col" key={story.key}>
            <StoryCard
              onOpen={onOpen}
              story={story}
              priority={index < 2}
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
  const [category, setCategory] = useState<WorldCategory>("All");
  const prefs = useOutletPrefs();
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [mobileSearch, setMobileSearch] = useState(false);
  const hydrated = useIsHydrated();
  const params = useSearchParams();
  const selected = tabs.find((tab) => tab === params.get("source")) ?? "all";
  const activeCategory: WorldCategory =
    selected === "all" ? category : categoryOfOutlet(selected);
  const categoryOutlets =
    activeCategory === "All" ? [] : outletsInCategory(activeCategory);
  const scroll = useRef<HTMLDivElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const hideHeader = useHideOnScroll(scroll);
  const wide = useMediaQuery("(min-width: 80rem)");
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  useSidebarSwipe(wide ? null : host, "right", setSidebarOpen);

  function togglePin(outlet: Outlet) {
    const pinned = prefs.pinned.includes(outlet)
      ? prefs.pinned.filter((item) => item !== outlet)
      : [...prefs.pinned, outlet];
    const muted = prefs.muted.filter((item) => item !== outlet);
    writeOutletPrefs({ muted, pinned });
  }

  function toggleMute(outlet: Outlet) {
    const muted = prefs.muted.includes(outlet)
      ? prefs.muted.filter((item) => item !== outlet)
      : [...prefs.muted, outlet];
    const pinned = prefs.pinned.filter((item) => item !== outlet);
    writeOutletPrefs({ muted, pinned });
  }

  const select = useCallback((tab: string) => {
    const next = tab === "all" ? "/world" : `/world?source=${tab}`;
    if (next !== window.location.pathname + window.location.search) {
      window.history.pushState(null, "", next);
    }
    scroll.current?.scrollTo({ top: 0 });
  }, []);
  const selectCategory = useCallback(
    (next: string) => {
      const target = worldCategories.find((item) => item === next) ?? "All";
      setCategory(target);
      if (selected !== "all") {
        select("all");
      }
    },
    [selected, select]
  );
  function changeSearch(value: string) {
    if (!query.trim() && value.trim()) {
      if (selected !== "all") {
        select("all");
      }
      if (category !== "All") {
        setCategory("All");
      }
    }
    setQuery(value);
  }
  const submitSearch = useCallback(
    (value: string) => {
      const trimmed = value.trim();
      scroll.current?.scrollTo({ top: 0 });
      if (trimmed) {
        selectCategory("All");
      }
      setSearch(trimmed);
    },
    [selectCategory]
  );
  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed !== search) {
      const timer = setTimeout(
        () => {
          scroll.current?.scrollTo({ top: 0 });
          setSearch(trimmed);
        },
        trimmed ? 250 : 0
      );
      return () => clearTimeout(timer);
    }
  }, [query, search]);
  useFeedSwipeNavigation(
    scroll,
    useCallback(
      (direction: -1 | 1) => {
        const next =
          worldCategories[worldCategories.indexOf(activeCategory) + direction];
        if (next) {
          selectCategory(next);
        }
      },
      [activeCategory, selectCategory]
    ),
    { reservedRightEdge: SIDEBAR_SWIPE_EDGE }
  );
  useEffect(() => {
    scroll.current?.scrollTo({ top: 0 });
    strip.current
      ?.querySelector(`[data-category-tab="${activeCategory}"]`)
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [activeCategory]);

  const browseParams = worldBrowseParams(prefs, {
    category: activeCategory,
    source: selected,
    sort,
    query: search,
  });
  const viewer = user?.id ?? "";
  const options = worldBrowseOptions(viewer, network.scope, browseParams);
  const enabled = hydrated && (network.ready || Boolean(network.error));
  const feed = useInfiniteQuery({ ...options, enabled });
  const updates = useWorldUpdates(
    enabled,
    viewer,
    options.queryKey,
    browseParams
  );
  const preview = worldUpdatePreview(updates.fresh);
  const [pullState, setPullState] = useState<FeedPullState>("idle");
  const { refresh } = updates;
  const canPull = enabled && Boolean(feed.data);
  useEffect(() => {
    const container = scroll.current;
    if (!container || !canPull) {
      return;
    }
    const controller = new AbortController();
    let busy = false;
    const unbind = bindFeedPull(container, {
      busy: () => busy,
      feedOffset: () => 0,
      setPullState,
      onRefresh: () => {
        busy = true;
        setPullState("refreshing");
        void (async () => {
          try {
            await refresh(controller.signal);
            if (!controller.signal.aborted) {
              setPullState("idle");
            }
          } catch {
            if (!controller.signal.aborted) {
              setPullState("error");
            }
          }
          busy = false;
        })();
      },
    });
    return () => {
      controller.abort();
      unbind();
      setPullState("idle");
    };
  }, [canPull, refresh]);
  const { fetchNextPage } = feed;
  const handleLoadMore = useCallback(() => {
    void fetchNextPage({ cancelRefetch: false });
  }, [fetchNextPage]);
  const first = feed.data?.pages[0];
  const visible = useMemo(
    () =>
      uniqueArticles(feed.data?.pages.flatMap((page) => page.stories) ?? []),
    [feed.data]
  );
  const total = first?.total ?? 0;
  const isSearching = Boolean(search && feed.isPending);
  const handleSelectSourceFromSearch = useCallback(
    (outlet: Outlet) => {
      setQuery("");
      setSearch("");
      setCategory(categoryOfOutlet(outlet));
      select(outlet);
      setSidebarOpen(false);
      setMobileSearch(false);
    },
    [select]
  );
  const handleSelectCategoryFromSearch = useCallback(
    (next: WorldCategory) => {
      setQuery("");
      setSearch("");
      selectCategory(next);
      setMobileSearch(false);
    },
    [selectCategory]
  );
  const searchOpen = mobileSearch || Boolean(query);
  function toggleWorldSearch() {
    if (searchOpen) {
      changeSearch("");
    }
    setMobileSearch(!searchOpen);
  }
  const sortMenu = (
    <WorldSortMenu
      sidebar={!wide}
      muted={prefs.muted}
      onResetAll={() => writeOutletPrefs({ muted: [], pinned: [] })}
      onSort={(next) => {
        scroll.current?.scrollTo({ top: 0 });
        setSort(next);
      }}
      onToggleMute={toggleMute}
      onTogglePin={togglePin}
      pinned={prefs.pinned}
      sort={sort}
    />
  );
  const sidebarCards = (
    <>
      {feed.data ? (
        <WorldSidebar
          updated={feed.dataUpdatedAt}
          selected={selected}
          showAllSources={selected === "all" && activeCategory === "All"}
          stories={visible}
          overview={first?.overview}
          opens={first?.opens ?? {}}
          onOpen={openStory}
          onSelectSource={handleSelectSourceFromSearch}
        />
      ) : (
        !feed.isError && (
          <WorldSidebarSkeleton
            showAllSources={selected === "all" && activeCategory === "All"}
          />
        )
      )}
      {user && <PostHistoryCard />}
    </>
  );
  return (
    <div
      data-sidebar-reveal=""
      ref={setHost}
      className="bg-background relative isolate flex min-h-0 min-w-0 flex-1 overflow-hidden xl:contents"
    >
      <div
        data-sidebar-page=""
        className="border-border/60 mx-auto flex min-h-0 min-w-0 flex-1 flex-col bg-[hsl(var(--background-alt))] sm:border-x xl:max-w-5xl"
      >
        <CollapsibleTopBar hidden={hideHeader}>
          <MobileTopBar
            search={{
              expanded: searchOpen,
              label: "Toggle World search",
              onToggle: toggleWorldSearch,
            }}
          />
        </CollapsibleTopBar>
        <Tabs
          className="flex min-h-0 flex-1 flex-col"
          onValueChange={selectCategory}
          value={activeCategory}
        >
          <div className="border-border/60 flex w-full min-w-0 shrink-0 items-center border-b">
            <div
              ref={strip}
              data-sidebar-scroll-x=""
              className="hide-native-scrollbar min-w-0 flex-1 overflow-x-auto"
            >
              <TabsList
                aria-label="World categories"
                className="flex h-auto w-max items-center gap-0 bg-transparent p-0"
              >
                {worldCategories.map((tab) => (
                  <AnimatedTabTrigger
                    className="focus-visible:bg-muted! focus-visible:text-foreground! focus:outline-none focus-visible:ring-0 focus-visible:ring-offset-0 focus-visible:outline-none"
                    data-category-tab={tab}
                    active={activeCategory === tab}
                    key={tab}
                    layoutId="world-category"
                    value={tab}
                  >
                    {tab}
                  </AnimatedTabTrigger>
                ))}
              </TabsList>
            </div>
            <button
              type="button"
              aria-label="Toggle World search"
              aria-expanded={searchOpen}
              className="icon-btn-3d mx-2 hidden size-9 shrink-0 place-items-center md:grid xl:hidden"
              onClick={toggleWorldSearch}
            >
              {searchOpen ? (
                <X className="size-4" />
              ) : (
                <Search className="size-4" />
              )}
            </button>
            {wide ? (
              sortMenu
            ) : (
              <Sheet open={sidebarOpen} onOpenChange={setSidebarOpen}>
                <SheetTrigger asChild>
                  <button
                    aria-label="World sidebar"
                    type="button"
                    className="icon-btn-inset mr-3 ml-2 grid size-9 shrink-0 place-items-center md:ml-0 xl:hidden"
                  >
                    <PanelRight className="size-4" />
                  </button>
                </SheetTrigger>
                <SidebarRevealContent
                  side="right"
                  host={host}
                  aria-describedby={undefined}
                >
                  <SheetTitle className="sr-only">World sidebar</SheetTitle>
                  <div className="flex shrink-0 items-center gap-2 p-3">
                    {sortMenu}
                    <SheetClose
                      aria-label="Close sidebar"
                      className="icon-btn-3d grid size-10 shrink-0 place-items-center"
                    >
                      <X className="size-4" />
                    </SheetClose>
                  </div>
                  <div className="hide-native-scrollbar flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain px-3 pt-1 pb-[calc(env(safe-area-inset-bottom)+1rem)] [&>*]:shrink-0">
                    {sidebarCards}
                  </div>
                </SidebarRevealContent>
              </Sheet>
            )}
          </div>
          {categoryOutlets.length > 0 ? (
            <div
              data-sidebar-scroll-x=""
              className="border-border/60 hide-native-scrollbar flex shrink-0 items-center gap-1.5 overflow-x-auto border-b px-3 py-2"
            >
              <button
                aria-pressed={selected === "all"}
                className={
                  selected === "all"
                    ? "orange-3d-surface inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg! bg-linear-to-b from-[#ff9500] to-[#e65500] px-2.5 py-1.5 text-xs font-semibold text-white"
                    : "chip-3d-raised text-muted-foreground hover:text-foreground inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg! px-2.5 py-1.5 text-xs font-medium"
                }
                onClick={() => selectCategory(activeCategory)}
                type="button"
              >
                <LayoutGrid aria-hidden="true" className="size-3.5 shrink-0" />
                <span>All in {activeCategory}</span>
              </button>
              {categoryOutlets.map((outlet) => (
                <button
                  aria-pressed={selected === outlet}
                  className={
                    selected === outlet
                      ? "orange-3d-surface inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg! bg-linear-to-b from-[#ff9500] to-[#e65500] px-2.5 py-1.5 text-xs font-semibold text-white"
                      : "chip-3d-raised text-muted-foreground hover:text-foreground inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg! px-2.5 py-1.5 text-xs font-medium"
                  }
                  key={outlet}
                  onClick={() => select(outlet)}
                  type="button"
                >
                  <OutletMark small source={outlet} />
                  <span>{outlets[outlet]}</span>
                </button>
              ))}
            </div>
          ) : null}
          {searchOpen && (
            <div className="border-border/60 border-b p-2 xl:hidden">
              <WorldSearch
                isSearching={isSearching}
                onOpenStory={openStory}
                onSearch={changeSearch}
                onSelectCategory={handleSelectCategoryFromSearch}
                onSelectSource={handleSelectSourceFromSearch}
                onSubmitSearch={submitSearch}
                query={query}
                stories={visible}
              />
            </div>
          )}
          <div className="relative min-h-0 flex-1">
            <FeedPullStatus state={pullState} />
            {preview && pullState === "idle" && (
              <button
                type="button"
                aria-label={`Show ${preview.label}`}
                className="panel-3d text-foreground focus-visible:ring-ring absolute top-3 left-1/2 z-20 flex max-w-[94%] -translate-x-1/2 cursor-pointer items-center gap-2.5 rounded-full! py-1.5 pr-1.5 pl-2.5 text-[13px] font-semibold whitespace-nowrap tabular-nums transition-transform hover:-translate-y-0.5 focus-visible:ring-2 active:translate-y-px motion-reduce:transition-none"
                onClick={() => {
                  updates.accept();
                  scroll.current?.scrollTo({ top: 0 });
                }}
              >
                <span aria-hidden className="flex -space-x-[7px]">
                  {preview.publishers.map((source) => (
                    <span
                      key={source}
                      className="flex size-[25px] items-center justify-center rounded-lg border-2 border-[hsl(var(--background-alt))] bg-white"
                    >
                      <OutletMark small source={source} />
                    </span>
                  ))}
                </span>
                <span>{preview.label}</span>
                <span
                  aria-hidden
                  className="orange-3d-surface grid size-[26px] shrink-0 place-items-center rounded-full! bg-linear-to-b from-[#ff9500] to-[#e65500] text-white"
                >
                  <ArrowUp className="size-4" strokeWidth={2.5} />
                </span>
              </button>
            )}
            <div
              className="hide-native-scrollbar h-full touch-pan-y overflow-x-hidden overflow-y-auto overscroll-y-contain"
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
                  {isSearching
                    ? `Searching for “${search}”…`
                    : `${total} ${total === 1 ? "result" : "results"} for “${search}” in ${selected === "all" ? "all outlets" : outlets[selected]}`}
                </output>
              )}
              {feed.data && search && !visible.length ? (
                <div className="p-6 text-center">
                  <button
                    className="btn-3d-gray px-3 py-2 text-sm"
                    type="button"
                    onClick={() => {
                      changeSearch("");
                      submitSearch("");
                    }}
                  >
                    Clear search
                  </button>
                </div>
              ) : (
                feed.data && (
                  <div
                    className={
                      isSearching
                        ? "opacity-70 transition-opacity duration-150"
                        : "transition-opacity duration-150"
                    }
                  >
                    <Stories
                      onOpen={openStory}
                      stories={visible}
                      more={
                        feed.hasNextPage && !feed.isFetching && !feed.isError
                      }
                      load={handleLoadMore}
                    />
                  </div>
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
          </div>
        </Tabs>
        <MobileBottomNav hidden={hideHeader} />
      </div>
      {wide ? (
        <aside className="border-border/60 hidden h-screen w-72 shrink-0 flex-col border-l xl:flex">
          <div className="relative z-40 shrink-0 p-3 pb-0">
            <WorldSearch
              isSearching={isSearching}
              onOpenStory={openStory}
              onSearch={changeSearch}
              onSelectCategory={handleSelectCategoryFromSearch}
              onSelectSource={handleSelectSourceFromSearch}
              onSubmitSearch={submitSearch}
              query={query}
              stories={visible}
            />
          </div>
          <div className="hide-native-scrollbar flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-3 pt-4">
            {sidebarCards}
          </div>
        </aside>
      ) : null}
    </div>
  );
}
