"use client";

import {
  categoryOfOutlet,
  outletsInCategory,
  readWorldPage,
  uniqueArticles,
  worldCategories,
} from "@asm/ui/lib/world-stories";
import type { WorldCategory } from "@asm/ui/lib/world-stories";
import { Separator } from "@asm/ui/shadui/separator";
import { Tabs, TabsList } from "@asm/ui/shadui/tabs";
import { keepPreviousData, useInfiniteQuery } from "@tanstack/react-query";
import { LayoutGrid, Search } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  memo,
  useMemo,
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { useSession } from "@/app/(main)/session-provider";
import { AnimatedTabTrigger } from "@/components/home/feedview/animated-tab-trigger";
import { FeedScrollbar } from "@/components/layouts/feed/feed-scrollbar";
import InfiniteScrollContainer from "@/components/layouts/feed/infinite-scroll-container";
import MobileBottomNav from "@/components/layouts/navigation/mobile/mobile-bottom-nav";
import FeedViewSkeleton from "@/components/layouts/skeletons/feed-view-skeleton";
import PostHistoryCard from "@/components/posts/views/post-history-card";
import { useWorldBookmarkKeys } from "@/components/world/bookmarks";
import { useWorldUpdates } from "@/components/world/use-world-updates";
import { OutletMark, WorldCard } from "@/components/world/world-card";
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
import type { Outlet, WorldStory } from "@/lib/world/stories";

const PREFS_KEY = "asm:world:prefs:v1";

interface OutletPrefs {
  muted: Outlet[];
  pinned: Outlet[];
}

function loadOutletPrefs(): OutletPrefs {
  if (typeof window === "undefined") {
    return { muted: [], pinned: [] };
  }
  try {
    const raw = window.localStorage.getItem(PREFS_KEY);
    if (!raw) {
      return { muted: [], pinned: [] };
    }
    const parsed = JSON.parse(raw) as Partial<OutletPrefs>;
    const allowed = new Set<string>(sources);
    const clean = (list: unknown) =>
      Array.isArray(list)
        ? list.filter(
            (item): item is Outlet =>
              typeof item === "string" && allowed.has(item)
          )
        : [];
    return { muted: clean(parsed.muted), pinned: clean(parsed.pinned) };
  } catch {
    return { muted: [], pinned: [] };
  }
}

const EMPTY_PREFS: OutletPrefs = { muted: [], pinned: [] };
let cachedPrefsRaw: string | null | undefined;
let cachedPrefsSnapshot: OutletPrefs = EMPTY_PREFS;
const prefsListeners = new Set<() => void>();

function subscribePrefs(listener: () => void) {
  prefsListeners.add(listener);
  return () => {
    prefsListeners.delete(listener);
  };
}

function getPrefsSnapshot(): OutletPrefs {
  if (typeof window === "undefined") {
    return EMPTY_PREFS;
  }
  try {
    const raw = window.localStorage.getItem(PREFS_KEY);
    if (raw !== cachedPrefsRaw) {
      cachedPrefsRaw = raw;
      cachedPrefsSnapshot = loadOutletPrefs();
    }
    return cachedPrefsSnapshot;
  } catch {
    return cachedPrefsSnapshot;
  }
}

function getServerPrefsSnapshot(): OutletPrefs {
  return EMPTY_PREFS;
}

function writeOutletPrefs(next: OutletPrefs) {
  const raw = JSON.stringify(next);
  cachedPrefsSnapshot = next;
  try {
    window.localStorage.setItem(PREFS_KEY, raw);
    cachedPrefsRaw = raw;
  } catch {
    // Keep the in-memory snapshot when storage writes fail.
    try {
      cachedPrefsRaw = window.localStorage.getItem(PREFS_KEY);
    } catch {
      cachedPrefsRaw = raw;
    }
  }
  for (const listener of prefsListeners) {
    listener();
  }
}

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
  const [category, setCategory] = useState<WorldCategory>("All");
  const prefs = useSyncExternalStore(
    subscribePrefs,
    getPrefsSnapshot,
    getServerPrefsSnapshot
  );
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [mobileSearch, setMobileSearch] = useState(false);
  const router = useRouter();
  const params = useSearchParams();
  const selected = tabs.find((tab) => tab === params.get("source")) ?? "all";
  const activeCategory: WorldCategory =
    selected === "all" ? category : categoryOfOutlet(selected);
  const categoryOutlets =
    activeCategory === "All" ? [] : outletsInCategory(activeCategory);
  const scroll = useRef<HTMLDivElement>(null);
  const strip = useRef<HTMLDivElement>(null);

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

  const select = useCallback(
    (tab: string) => {
      router.push(tab === "all" ? "/world" : `/world?source=${tab}`, {
        scroll: false,
      });
    },
    [router]
  );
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
    if (trimmed.length !== 1) {
      const timer = setTimeout(
        () => {
          scroll.current?.scrollTo({ top: 0 });
          setSearch(trimmed);
        },
        trimmed ? 250 : 0
      );
      return () => clearTimeout(timer);
    }
  }, [query]);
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
    )
  );
  useEffect(() => {
    scroll.current?.scrollTo({ top: 0 });
    strip.current
      ?.querySelector(`[data-category-tab="${activeCategory}"]`)
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [activeCategory]);

  const pinnedParam = prefs.pinned.join(",");
  const mutedParam = prefs.muted.join(",");
  const queryKey = [
    "world-feed",
    user?.id,
    network.scope,
    selected,
    activeCategory,
    sort,
    search,
    pinnedParam,
    mutedParam,
  ];
  const updates = useWorldUpdates(
    true,
    user?.id ?? "",
    queryKey,
    new URLSearchParams({
      category: activeCategory,
      source: selected,
      sort,
      q: search,
      ...(pinnedParam ? { pinned: pinnedParam } : {}),
      ...(mutedParam ? { muted: mutedParam } : {}),
    }).toString()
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
              category: activeCategory,
              source: selected,
              sort,
              q: search,
              ...(pinnedParam ? { pinned: pinnedParam } : {}),
              ...(mutedParam ? { muted: mutedParam } : {}),
              ...(cursor ? { cursor } : {}),
            },
          }),
        pageParam
      ),
    getNextPageParam: (page, _pages, _last, used) =>
      page.nextCursor && !used.includes(page.nextCursor)
        ? page.nextCursor
        : undefined,
    placeholderData: keepPreviousData,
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
  const isSearching = feed.isPlaceholderData && feed.isFetching;
  const handleSelectSourceFromSearch = useCallback(
    (outlet: Outlet) => {
      setQuery("");
      setSearch("");
      setCategory(categoryOfOutlet(outlet));
      select(outlet);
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
  return (
    <>
      <div className="border-border/60 mx-auto flex min-w-0 flex-1 flex-col bg-[hsl(var(--background-alt))] sm:border-x lg:max-w-5xl">
        <Tabs
          className="flex min-h-0 flex-1 flex-col"
          onValueChange={selectCategory}
          value={activeCategory}
        >
          <div className="border-border/60 flex min-w-0 shrink-0 items-center border-b">
            <div
              ref={strip}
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
          </div>
          {categoryOutlets.length > 0 ? (
            <div className="border-border/60 hide-native-scrollbar flex shrink-0 items-center gap-1.5 overflow-x-auto border-b px-3 py-2">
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
          {(mobileSearch || query) && (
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
                      key={JSON.stringify([
                        selected,
                        activeCategory,
                        sort,
                        search,
                        pinnedParam,
                        mutedParam,
                      ])}
                      stories={visible}
                      more={
                        feed.hasNextPage && !feed.isFetching && !feed.isError
                      }
                      load={() => {
                        void feed.fetchNextPage({ cancelRefetch: false });
                      }}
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
            <FeedScrollbar containerRef={scroll} />
          </div>
        </Tabs>
      </div>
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
          {user && <PostHistoryCard mediaQuery="(min-width: 80rem)" />}
        </div>
      </aside>
      <MobileBottomNav />
    </>
  );
}
