import { searchWorld } from "@asm/ui/lib/world-filters";
import {
  outlets,
  outletThemes,
  sources,
  worldCategories,
} from "@asm/ui/lib/world-stories";
import type {
  Outlet,
  WorldCategory,
  WorldStory,
} from "@asm/ui/lib/world-stories";
import { Input } from "@asm/ui/shadui/input";
import { formatDistanceToNowStrict } from "date-fns";
import {
  ArrowUpRight,
  Check,
  ChevronDown,
  Clock,
  CornerDownLeft,
  EyeOff,
  Flame,
  History,
  LayoutGrid,
  Loader2,
  MousePointerClick,
  Pin,
  Search,
  Shuffle,
  SlidersHorizontal,
  X,
} from "lucide-react";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { FeedSettingsMenu } from "@/components/home/feedview/feed-settings-menu";
import { cn } from "@/lib/utils";
import { worldSorts } from "@/lib/world/filters";
import type { WorldSort } from "@/lib/world/filters";

import { OutletMark } from "./world-card";

const icons = {
  Mixed: Shuffle,
  Latest: Clock,
  Trending: Flame,
  "Most opened": MousePointerClick,
  Oldest: History,
};

const descriptions: Record<WorldSort, string> = {
  Mixed: "Default order for the selected sources",
  Latest: "Newest stories first",
  Trending: "Today’s opens weighted by story age",
  "Most opened": "Most opens on World today",
  Oldest: "Oldest stories first",
};

const EMPTY_OUTLETS: readonly Outlet[] = [];

export function WorldSortMenu({
  sort,
  onSort,
  pinned = EMPTY_OUTLETS,
  muted = EMPTY_OUTLETS,
  onTogglePin,
  onToggleMute,
  onResetAll,
}: {
  sort: WorldSort;
  onSort: (next: WorldSort) => void;
  pinned?: readonly Outlet[];
  muted?: readonly Outlet[];
  onTogglePin?: (outlet: Outlet) => void;
  onToggleMute?: (outlet: Outlet) => void;
  onResetAll?: () => void;
}) {
  const [manageOpen, setManageOpen] = useState(false);
  const [outletQuery, setOutletQuery] = useState("");
  const pinnedSet = useMemo(() => new Set(pinned), [pinned]);
  const mutedSet = useMemo(() => new Set(muted), [muted]);
  const isCustomized =
    sort !== "Mixed" || pinned.length > 0 || muted.length > 0;
  const filteredOutlets = useMemo(() => {
    const q = outletQuery.trim().toLowerCase();
    const list = q
      ? sources.filter(
          (outlet) =>
            outlets[outlet].toLowerCase().includes(q) ||
            outletThemes[outlet].category.toLowerCase().includes(q) ||
            outletThemes[outlet].group.toLowerCase().includes(q)
        )
      : [...sources];
    // Float pinned outlets to the top and sink muted ones to the bottom.
    function rank(id: Outlet) {
      if (pinnedSet.has(id)) {
        return 0;
      }
      if (mutedSet.has(id)) {
        return 2;
      }
      return 1;
    }
    return list.toSorted((a, b) => rank(a) - rank(b));
  }, [mutedSet, outletQuery, pinnedSet]);

  return (
    <div className="mx-2 flex shrink-0">
      <FeedSettingsMenu
        label={`Sort World by ${sort}`}
        isCustomized={isCustomized}
        onReset={() => {
          onSort("Mixed");
          onResetAll?.();
        }}
      >
        <div className="flex flex-col gap-1.5">
          {worldSorts.map((option) => {
            const Icon = icons[option];
            const active = sort === option;
            const filled = active && option !== "Mixed";
            return (
              <button
                key={option}
                type="button"
                aria-pressed={active}
                className={cn(
                  "focus-visible:ring-ring text-foreground flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-2.5 py-2 text-left transition-colors focus-visible:ring-2 focus-visible:outline-none active:translate-y-px",
                  !active && "group sidebar-row-hover",
                  active && !filled && "surface-3d bg-card",
                  filled &&
                    "orange-3d-surface bg-linear-to-b from-[#ff9500] to-[#e65500] text-white"
                )}
                onClick={() => onSort(option)}
              >
                <span
                  className={cn(
                    "flex size-8 shrink-0 items-center justify-center rounded-lg",
                    filled && "bg-white/20 text-white",
                    active &&
                      !filled &&
                      "orange-3d-surface bg-linear-to-b from-[#ff9500] to-[#e65500] text-white",
                    !active &&
                      "chip-3d-raised text-muted-foreground group-hover:text-foreground"
                  )}
                >
                  <Icon className="size-4" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[13px] leading-tight font-semibold">
                    {option}
                  </span>
                  <span
                    className={cn(
                      "block text-[11px] leading-tight",
                      filled
                        ? "text-white/80"
                        : "text-muted-foreground group-hover:text-inherit"
                    )}
                  >
                    {descriptions[option]}
                  </span>
                </span>
                {active && (
                  <Check
                    aria-hidden
                    className={cn(
                      "size-4 shrink-0",
                      filled ? "text-white" : "text-orange-500"
                    )}
                    strokeWidth={3}
                  />
                )}
              </button>
            );
          })}
          {onTogglePin && onToggleMute ? (
            <div className="border-border/60 mt-1.5 border-t pt-2.5">
              <button
                type="button"
                aria-expanded={manageOpen}
                className="hover:bg-accent/40 flex w-full cursor-pointer items-center justify-between gap-2 rounded-xl px-1.5 py-1.5 transition-colors"
                onClick={() => setManageOpen((open) => !open)}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <span className="chip-3d-raised text-muted-foreground flex size-7 shrink-0 items-center justify-center rounded-lg">
                    <SlidersHorizontal className="size-3.5" />
                  </span>
                  <span className="min-w-0 text-left">
                    <span className="text-foreground block text-xs font-semibold">
                      Tune outlets
                    </span>
                    <span className="text-muted-foreground block text-[10px]">
                      {pinned.length || muted.length
                        ? `${pinned.length} pinned · ${muted.length} muted`
                        : `${sources.length} sources`}
                    </span>
                  </span>
                </span>
                <span className="chip-3d-raised text-muted-foreground inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium">
                  <span>{manageOpen ? "Hide" : "Manage"}</span>
                  <ChevronDown
                    className={cn(
                      "size-3 transition-transform duration-150",
                      manageOpen && "rotate-180"
                    )}
                  />
                </span>
              </button>
              {manageOpen ? (
                <div className="mt-2 flex flex-col gap-2">
                  <div className="relative">
                    <Search
                      aria-hidden
                      className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2"
                    />
                    <Input
                      aria-label="Filter outlets"
                      className="h-8 pr-8 pl-8 text-xs"
                      onChange={(event) => setOutletQuery(event.target.value)}
                      placeholder="Filter outlets…"
                      value={outletQuery}
                    />
                    {outletQuery ? (
                      <button
                        aria-label="Clear outlet filter"
                        className="text-muted-foreground hover:text-foreground absolute inset-y-0 right-0 grid w-8 cursor-pointer place-items-center"
                        onClick={() => setOutletQuery("")}
                        type="button"
                      >
                        <X className="size-3.5" />
                      </button>
                    ) : null}
                  </div>
                  <div className="well-3d hide-native-scrollbar max-h-60 overflow-y-auto rounded-xl! p-1">
                    {filteredOutlets.length === 0 ? (
                      <p className="text-muted-foreground py-4 text-center text-xs">
                        No outlets match “{outletQuery}”
                      </p>
                    ) : (
                      <div className="divide-border/40 flex flex-col divide-y">
                        {filteredOutlets.map((outlet) => {
                          const isPinned = pinnedSet.has(outlet);
                          const isMuted = mutedSet.has(outlet);
                          const theme = outletThemes[outlet];
                          return (
                            <div
                              className={cn(
                                "flex items-center gap-2.5 rounded-lg px-2 py-1.5 transition-colors",
                                isPinned && "bg-orange-500/8",
                                isMuted && "opacity-60"
                              )}
                              key={outlet}
                            >
                              <OutletMark small source={outlet} />
                              <span className="min-w-0 flex-1">
                                <span
                                  className={cn(
                                    "text-foreground block truncate text-xs font-semibold",
                                    isMuted &&
                                      "text-muted-foreground line-through"
                                  )}
                                >
                                  {outlets[outlet]}
                                </span>
                                <span className="text-muted-foreground block truncate text-[10px]">
                                  {theme.category}
                                </span>
                              </span>
                              <span className="flex shrink-0 items-center gap-1">
                                <button
                                  aria-label={`Pin ${outlets[outlet]}`}
                                  aria-pressed={isPinned}
                                  className={cn(
                                    "flex size-7 cursor-pointer items-center justify-center rounded-lg! transition-colors active:translate-y-px",
                                    isPinned
                                      ? "orange-3d-surface bg-linear-to-b from-[#ff9500] to-[#e65500] text-white"
                                      : "chip-3d-raised text-muted-foreground hover:text-foreground"
                                  )}
                                  onClick={() => onTogglePin(outlet)}
                                  title={
                                    isPinned ? "Unpin outlet" : "Pin outlet"
                                  }
                                  type="button"
                                >
                                  <Pin
                                    className={cn(
                                      "size-3.5",
                                      isPinned && "fill-current"
                                    )}
                                  />
                                </button>
                                <button
                                  aria-label={`Mute ${outlets[outlet]}`}
                                  aria-pressed={isMuted}
                                  className={cn(
                                    "flex size-7 cursor-pointer items-center justify-center rounded-lg! transition-colors active:translate-y-px",
                                    isMuted
                                      ? "border border-red-500/50 bg-red-500/18 text-red-500"
                                      : "chip-3d-raised text-muted-foreground hover:text-red-500"
                                  )}
                                  onClick={() => onToggleMute(outlet)}
                                  title={
                                    isMuted ? "Unmute outlet" : "Mute outlet"
                                  }
                                  type="button"
                                >
                                  <EyeOff className="size-3.5" />
                                </button>
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                  {(pinned.length > 0 || muted.length > 0) && onResetAll ? (
                    <button
                      className="chip-3d-raised text-muted-foreground hover:text-foreground w-full cursor-pointer rounded-lg py-1.5 text-[11px] font-semibold"
                      onClick={onResetAll}
                      type="button"
                    >
                      Reset outlet preferences
                    </button>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      </FeedSettingsMenu>
    </div>
  );
}

const RECENT_SEARCHES_KEY = "asm:world:recent-searches:v1";
const MAX_RECENT_SEARCHES = 6;
const EMPTY_RECENT: readonly string[] = [];
const EMPTY_STORIES: readonly WorldStory[] = [];
let cachedRecentRaw: string | null | undefined;
let cachedRecentSnapshot: readonly string[] = EMPTY_RECENT;
const recentListeners = new Set<() => void>();

function subscribeRecent(listener: () => void) {
  recentListeners.add(listener);
  return () => {
    recentListeners.delete(listener);
  };
}

function getRecentSnapshot(): readonly string[] {
  if (typeof window === "undefined") {
    return EMPTY_RECENT;
  }
  try {
    const raw = window.localStorage.getItem(RECENT_SEARCHES_KEY);
    if (raw !== cachedRecentRaw) {
      cachedRecentRaw = raw;
      const parsed: unknown = raw ? JSON.parse(raw) : [];
      cachedRecentSnapshot = Array.isArray(parsed)
        ? parsed
            .filter((item): item is string => typeof item === "string")
            .map((item) => item.trim())
            .filter(Boolean)
            .slice(0, MAX_RECENT_SEARCHES)
        : EMPTY_RECENT;
    }
    return cachedRecentSnapshot;
  } catch {
    return cachedRecentSnapshot;
  }
}

function getServerRecentSnapshot(): readonly string[] {
  return EMPTY_RECENT;
}

function writeRecentSearches(next: readonly string[]) {
  const cleaned = next.slice(0, MAX_RECENT_SEARCHES);
  const raw = JSON.stringify(cleaned);
  cachedRecentSnapshot = cleaned;
  try {
    window.localStorage.setItem(RECENT_SEARCHES_KEY, raw);
    cachedRecentRaw = raw;
  } catch {
    // Keep the in-memory snapshot when storage writes fail.
    try {
      cachedRecentRaw = window.localStorage.getItem(RECENT_SEARCHES_KEY);
    } catch {
      cachedRecentRaw = raw;
    }
  }
  for (const listener of recentListeners) {
    listener();
  }
}

function pushRecentSearch(term: string) {
  const trimmed = term.trim();
  if (!trimmed) {
    return;
  }
  const lower = trimmed.toLowerCase();
  const current = getRecentSnapshot();
  writeRecentSearches([
    trimmed,
    ...current.filter((item) => item.toLowerCase() !== lower),
  ]);
}

function clearRecentSearches() {
  writeRecentSearches([]);
}

const browsableCategories = worldCategories.filter(
  (category) => category !== "All"
);

export function WorldSearch({
  query,
  onSearch,
  onSubmitSearch,
  onSelectSource,
  onSelectCategory,
  onOpenStory,
  stories = EMPTY_STORIES,
  isSearching = false,
}: {
  query: string;
  onSearch: (value: string) => void;
  onSubmitSearch?: (value: string) => void;
  onSelectSource?: (outlet: Outlet) => void;
  onSelectCategory?: (category: WorldCategory) => void;
  onOpenStory?: (story: WorldStory) => void;
  stories?: readonly WorldStory[];
  isSearching?: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const container = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const recent = useSyncExternalStore(
    subscribeRecent,
    getRecentSnapshot,
    getServerRecentSnapshot
  );
  const trimmed = query.trim();
  const lower = trimmed.toLowerCase();

  useEffect(() => {
    if (open) {
      const handlePointerDown = (event: PointerEvent) => {
        const { target } = event;
        if (target instanceof Node && !container.current?.contains(target)) {
          setOpen(false);
        }
      };
      document.addEventListener("pointerdown", handlePointerDown);
      return () => {
        document.removeEventListener("pointerdown", handlePointerDown);
      };
    }
  }, [open]);

  const matchingOutlets = lower
    ? sources
        .filter(
          (outlet) =>
            outlets[outlet].toLowerCase().includes(lower) ||
            outletThemes[outlet].category.toLowerCase().includes(lower) ||
            outletThemes[outlet].group.toLowerCase().includes(lower)
        )
        .slice(0, 4)
    : [];

  const matchingCategories = lower
    ? browsableCategories
        .filter((category) => category.toLowerCase().includes(lower))
        .slice(0, 3)
    : browsableCategories;

  const matchingStories = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    if (normalized.length < 2 || !stories.length) {
      return [];
    }
    return searchWorld([...stories], "all", normalized).slice(0, 4);
  }, [query, stories]);

  function submit(value: string) {
    const next = value.trim();
    if (next) {
      pushRecentSearch(next);
    }
    onSearch(next);
    onSubmitSearch?.(next);
    setOpen(false);
    input.current?.blur();
  }

  const showDropdown =
    open &&
    (lower
      ? true
      : recent.length > 0 ||
        (onSelectCategory && browsableCategories.length > 0));

  return (
    <div className="relative shrink-0" ref={container}>
      <Search
        aria-hidden
        className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 z-10 size-4 -translate-y-1/2"
      />
      <Input
        ref={input}
        aria-label="Search World"
        aria-expanded={showDropdown}
        autoComplete="off"
        spellCheck={false}
        placeholder="Search World"
        className="h-10 pr-10 pl-9 text-base focus:outline-none focus-visible:ring-0! focus-visible:ring-offset-0! focus-visible:outline-none! sm:text-sm"
        maxLength={160}
        value={query}
        onFocus={() => setOpen(true)}
        onChange={(event) => {
          onSearch(event.target.value);
          setOpen(true);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            submit(query);
          } else if (event.key === "Escape") {
            if (open) {
              setOpen(false);
            } else if (query) {
              onSearch("");
            }
          }
        }}
      />
      <div className="absolute inset-y-0 right-0 flex items-center pr-1">
        {isSearching ? (
          <Loader2
            aria-label="Searching World"
            className="text-muted-foreground mr-1 size-3.5 animate-spin"
          />
        ) : null}
        {query ? (
          <button
            type="button"
            aria-label="Clear World search"
            className="text-muted-foreground hover:text-foreground grid size-8 cursor-pointer place-items-center"
            onClick={() => {
              onSearch("");
              onSubmitSearch?.("");
              setOpen(true);
              input.current?.focus();
            }}
          >
            <X className="size-4" />
          </button>
        ) : null}
      </div>
      {showDropdown ? (
        <div
          aria-label="World search suggestions"
          className="panel-3d absolute top-full right-0 left-0 z-40 mt-2 max-w-[calc(100vw-1.5rem)] overflow-hidden rounded-2xl xl:left-auto xl:w-104"
        >
          {lower ? (
            <>
              <div className="hide-native-scrollbar flex max-h-96 flex-col gap-3 overflow-y-auto p-2.5">
                {matchingOutlets.length > 0 && onSelectSource ? (
                  <section aria-label="Matching outlets">
                    <p className="text-muted-foreground px-2 pb-1.5 text-[10px] font-semibold tracking-wider uppercase">
                      Outlets
                    </p>
                    <div className="flex flex-col gap-1">
                      {matchingOutlets.map((outlet) => (
                        <button
                          key={outlet}
                          type="button"
                          className="group sidebar-row-hover flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-2 py-2 text-left active:translate-y-px"
                          onClick={() => {
                            onSelectSource(outlet);
                            setOpen(false);
                            input.current?.blur();
                          }}
                        >
                          <OutletMark medium source={outlet} />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-[13px] leading-tight font-semibold">
                              {outlets[outlet]}
                            </span>
                            <span className="text-muted-foreground block truncate text-[11px] leading-tight group-hover:text-inherit group-hover:opacity-80">
                              {outletThemes[outlet].category}
                            </span>
                          </span>
                          <ArrowUpRight
                            aria-hidden
                            className="text-muted-foreground size-3.5 shrink-0 opacity-60 group-hover:text-inherit group-hover:opacity-100"
                          />
                        </button>
                      ))}
                    </div>
                  </section>
                ) : null}
                {matchingCategories.length > 0 && onSelectCategory ? (
                  <section aria-label="Matching categories">
                    <p className="text-muted-foreground px-2 pb-1.5 text-[10px] font-semibold tracking-wider uppercase">
                      Categories
                    </p>
                    <div className="flex flex-wrap gap-1.5 px-1">
                      {matchingCategories.map((category) => (
                        <button
                          key={category}
                          type="button"
                          className="chip-3d-raised sidebar-row-hover text-foreground inline-flex cursor-pointer items-center gap-1.5 rounded-lg! px-2.5 py-1.5 text-xs font-medium active:translate-y-px"
                          onClick={() => {
                            onSelectCategory(category);
                            setOpen(false);
                            input.current?.blur();
                          }}
                        >
                          <LayoutGrid aria-hidden className="size-3.5" />
                          <span>{category}</span>
                        </button>
                      ))}
                    </div>
                  </section>
                ) : null}
                {matchingStories.length > 0 ? (
                  <section aria-label="Matching stories">
                    <p className="text-muted-foreground px-2 pb-1.5 text-[10px] font-semibold tracking-wider uppercase">
                      Stories
                    </p>
                    <div className="flex flex-col gap-1">
                      {matchingStories.map((story) => (
                        <a
                          key={story.key}
                          href={story.url}
                          rel="noopener noreferrer"
                          target="_blank"
                          className="group sidebar-row-hover flex items-start gap-2.5 rounded-xl px-2 py-2 active:translate-y-px"
                          onClick={() => {
                            onOpenStory?.(story);
                            pushRecentSearch(trimmed);
                            setOpen(false);
                          }}
                        >
                          <span className="mt-0.5 shrink-0">
                            <OutletMark medium source={story.source} />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="line-clamp-2 text-[13px] leading-snug font-medium">
                              {story.title}
                            </span>
                            <span className="text-muted-foreground mt-0.5 block truncate text-[11px] group-hover:text-inherit group-hover:opacity-80">
                              {outlets[story.source]}
                              {story.published > 0
                                ? ` · ${formatDistanceToNowStrict(story.published)}`
                                : ""}
                            </span>
                          </span>
                          <ArrowUpRight
                            aria-hidden
                            className="text-muted-foreground mt-1 size-3.5 shrink-0 opacity-40 group-hover:text-inherit group-hover:opacity-100"
                          />
                        </a>
                      ))}
                    </div>
                  </section>
                ) : null}
              </div>
              <div className="border-border/60 border-t bg-[hsl(var(--background))]/50 p-2">
                <button
                  type="button"
                  className="group sidebar-row-hover flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-2.5 py-2 text-left active:translate-y-px"
                  onClick={() => submit(trimmed)}
                >
                  <span className="orange-3d-surface flex size-7 shrink-0 items-center justify-center rounded-lg bg-linear-to-b from-[#ff9500] to-[#e65500] text-white">
                    <Search aria-hidden className="size-3.5" />
                  </span>
                  <span className="min-w-0 flex-1 truncate text-[13px] font-semibold">
                    Search all outlets for “{trimmed}”
                  </span>
                  <span className="chip-3d-raised text-muted-foreground group-hover:text-foreground inline-flex shrink-0 items-center gap-1 rounded-md! px-1.5 py-0.5 text-[10px] font-semibold">
                    <CornerDownLeft aria-hidden className="size-2.5" />
                    <span>Enter</span>
                  </span>
                </button>
              </div>
            </>
          ) : (
            <div className="flex flex-col gap-3 p-2.5">
              {recent.length > 0 ? (
                <section aria-label="Recent searches">
                  <div className="flex items-center justify-between px-2 pb-1.5">
                    <p className="text-muted-foreground text-[10px] font-semibold tracking-wider uppercase">
                      Recent
                    </p>
                    <button
                      type="button"
                      className="text-muted-foreground hover:text-foreground cursor-pointer text-[10px] font-semibold"
                      onClick={clearRecentSearches}
                    >
                      Clear
                    </button>
                  </div>
                  <div className="flex flex-col gap-1">
                    {recent.map((item) => (
                      <button
                        key={item}
                        type="button"
                        className="group sidebar-row-hover flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-2 py-1.5 text-left text-[13px] font-medium active:translate-y-px"
                        onClick={() => submit(item)}
                      >
                        <span className="chip-3d-raised text-muted-foreground flex size-6 shrink-0 items-center justify-center rounded-md!">
                          <History aria-hidden className="size-3" />
                        </span>
                        <span className="min-w-0 flex-1 truncate">{item}</span>
                        <CornerDownLeft
                          aria-hidden
                          className="text-muted-foreground size-3 shrink-0 opacity-0 group-hover:text-inherit group-hover:opacity-80"
                        />
                      </button>
                    ))}
                  </div>
                </section>
              ) : null}
              {onSelectCategory && browsableCategories.length > 0 ? (
                <section
                  aria-label="Browse categories"
                  className={
                    recent.length > 0 ? "border-border/60 border-t pt-2.5" : ""
                  }
                >
                  <p className="text-muted-foreground px-2 pb-1.5 text-[10px] font-semibold tracking-wider uppercase">
                    Browse categories
                  </p>
                  <div className="flex flex-wrap gap-1.5 px-1 pb-0.5">
                    {browsableCategories.map((category) => (
                      <button
                        key={category}
                        type="button"
                        className="chip-3d-raised sidebar-row-hover text-foreground inline-flex cursor-pointer items-center gap-1.5 rounded-lg! px-2.5 py-1.5 text-xs font-medium active:translate-y-px"
                        onClick={() => {
                          onSelectCategory(category);
                          setOpen(false);
                          input.current?.blur();
                        }}
                      >
                        <span>{category}</span>
                      </button>
                    ))}
                  </div>
                </section>
              ) : null}
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}
