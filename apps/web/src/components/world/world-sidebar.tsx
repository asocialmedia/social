import { worldStats } from "@asm/ui/lib/world-filters";
import {
  outlets,
  outletsInCategory,
  sources,
  worldCategories,
} from "@asm/ui/lib/world-stories";
import type { Outlet, WorldPage, WorldStory } from "@asm/ui/lib/world-stories";
import { Skeleton } from "@asm/ui/shadui/skeleton";
import {
  ArrowUpRight,
  Clock,
  Flame,
  Globe,
  MessageCircle,
  Newspaper,
  Radio,
} from "lucide-react";

import { formatNumber } from "@/lib/utils";

import { OutletMark } from "./world-card";

const sourceGroups = worldCategories
  .filter((category) => category !== "All")
  .map((category) => ({
    category,
    outlets: outletsInCategory(category).toSorted((a, b) =>
      outlets[a].localeCompare(outlets[b])
    ),
  }))
  .filter((group) => group.outlets.length > 0);

interface SidebarProps {
  overview?: WorldPage["overview"];
  updated: number;
  selected: Outlet | "all";
  showAllSources?: boolean;
  stories: WorldStory[];
  opens: Record<string, number>;
  onOpen: (story: WorldStory) => void;
  onSelectSource?: (outlet: Outlet) => void;
}

export function WorldSidebar({
  overview,
  updated,
  selected,
  showAllSources,
  stories,
  opens,
  onOpen,
  onSelectSource,
}: SidebarProps) {
  const all = selected === "all";
  const displaySources = showAllSources ?? all;
  const hn = selected === "hackernews";
  const name = all ? "World" : outlets[selected];
  const { score } = worldStats(
    overview?.popular ?? stories,
    selected,
    opens,
    updated
  );
  const { ranked, popular, stats } =
    overview ?? worldStats(stories, selected, opens, updated);
  const hasRank = typeof ranked === "boolean" ? ranked : ranked.length > 0;
  const topStories = popular.slice(0, 10);

  const statStyles = all
    ? ([
        { bar: "segment-3d-orange", color: "text-orange-500", icon: Newspaper },
        { bar: "segment-3d-bluesky", color: "text-sky-500", icon: Radio },
        { bar: "segment-3d", color: "text-muted-foreground", icon: Clock },
      ] as const)
    : ([
        { bar: "segment-3d-orange", color: "text-orange-500", icon: Newspaper },
        {
          bar: "segment-3d-bluesky",
          color: "text-sky-500",
          icon: hn ? Flame : Clock,
        },
        {
          bar: "segment-3d",
          color: "text-muted-foreground",
          icon: hn ? MessageCircle : Clock,
        },
      ] as const);
  const statEntries = Object.entries(stats).map(([label, value], index) => {
    const style = statStyles[index] ?? statStyles[2];
    return { ...style, label, value };
  });
  const totalStats = statEntries.reduce((sum, item) => sum + item.value, 0);
  const [headlineStat] = statEntries;

  function row(story: WorldStory, index: number, showScore: boolean) {
    const openLabel = score(story) === 1 ? "open" : "opens";
    function visit(event: React.MouseEvent) {
      if (event.button === 0 || event.button === 1) {
        onOpen(story);
      }
    }
    return (
      <a
        key={story.key}
        href={story.url}
        rel="noopener noreferrer"
        target="_blank"
        onClick={visit}
        onAuxClick={visit}
        className="group hover:bg-accent/40 flex items-start gap-2.5 px-0.5 py-2.5 transition-colors first:pt-2 last:pb-1"
      >
        <span
          aria-hidden="true"
          className={
            index === 0 && showScore
              ? "orange-3d-surface mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-lg bg-linear-to-b from-[#ff9500] to-[#e65500] text-[11px] font-bold text-white tabular-nums"
              : "chip-3d-raised text-muted-foreground mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-lg text-[11px] font-bold tabular-nums"
          }
        >
          {index + 1}
        </span>
        <span className="min-w-0 flex-1 space-y-1">
          <span className="text-foreground line-clamp-2 text-[13px] leading-snug font-semibold wrap-anywhere">
            {story.title}
          </span>
          <span className="text-muted-foreground flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px]">
            {all ? (
              <span className="inline-flex min-w-0 items-center gap-1">
                <OutletMark small source={story.source} />
                <span className="truncate">{outlets[story.source]}</span>
              </span>
            ) : null}
            {showScore ? (
              <span className="inline-flex items-center gap-0.5 font-medium tabular-nums">
                {all ? <span aria-hidden="true">·</span> : null}
                <Flame aria-hidden="true" className="size-3 text-orange-500" />
                {formatNumber(score(story))} {hn ? "points" : openLabel}
              </span>
            ) : null}
          </span>
        </span>
        <span
          aria-hidden="true"
          className="icon-btn-3d text-muted-foreground group-hover:text-foreground mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full"
        >
          <ArrowUpRight className="size-3.5" />
        </span>
      </a>
    );
  }

  return (
    <>
      <section className="surface-3d space-y-4 rounded-2xl! p-4">
        <div className="flex items-center gap-2.5">
          {all ? (
            <span className="orange-3d-surface grid size-9 shrink-0 place-items-center rounded-xl bg-linear-to-b from-[#ff9500] to-[#e65500] text-white">
              <Globe aria-hidden="true" className="size-4" />
            </span>
          ) : (
            <OutletMark source={selected} />
          )}
          <h2 className="flex-1 text-sm font-semibold">{name} Stats</h2>
          <span
            className="chip-3d-raised rounded-full px-2.5 py-1 text-xs font-bold tabular-nums"
            title={
              headlineStat
                ? `${headlineStat.label}: ${headlineStat.value}`
                : "0"
            }
          >
            <span className="sr-only">{headlineStat?.label ?? "Total"} </span>
            {formatNumber(headlineStat?.value ?? 0)}
          </span>
        </div>
        {totalStats > 0 ? (
          <div
            className="segmented-3d flex h-3.5 gap-0.5 rounded-full! p-[3px]"
            aria-hidden
          >
            {statEntries
              .filter((item) => item.value > 0)
              .map((item) => (
                <span
                  key={item.label}
                  style={{ flex: Math.log10(item.value + 1) }}
                  className={`${item.bar} rounded-full`}
                />
              ))}
          </div>
        ) : null}
        <dl className="divide-border/60 divide-y">
          {statEntries.map(({ label, value, icon: Icon, color }) => (
            <div
              key={label}
              className="flex items-center justify-between gap-2 py-2.5 first:pt-0 last:pb-0"
            >
              <dt className="flex items-center gap-2.5 text-sm">
                <Icon aria-hidden="true" className={`size-4 ${color}`} />
                {label}
              </dt>
              <dd
                title={String(value)}
                className="text-sm font-semibold tabular-nums"
              >
                {formatNumber(value)}
              </dd>
            </div>
          ))}
        </dl>
      </section>

      {displaySources ? (
        <section className="surface-3d space-y-3 rounded-2xl! p-4">
          <div className="flex items-center gap-2.5">
            <span className="orange-3d-surface grid size-9 shrink-0 place-items-center rounded-xl bg-linear-to-b from-[#ff9500] to-[#e65500] text-white">
              <Radio aria-hidden="true" className="size-4" />
            </span>
            <div className="min-w-0 flex-1">
              <h2 className="truncate text-sm leading-tight font-semibold">
                All Sources
              </h2>
              <p className="text-muted-foreground mt-0.5 truncate text-[11px] leading-tight">
                {sourceGroups.length} topics · Pick a feed
              </p>
            </div>
            <span className="chip-3d-raised shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-bold tabular-nums">
              {sources.length}
            </span>
          </div>
          <div className="relative">
            <div className="hide-native-scrollbar -mx-1.5 flex max-h-72 flex-col gap-3 overflow-y-auto px-1.5 pb-4">
              {sourceGroups.map((group) => (
                <div key={group.category} className="space-y-1">
                  <p className="text-muted-foreground px-2 text-[10px] font-semibold tracking-wider uppercase">
                    {group.category}
                  </p>
                  <div className="flex flex-col gap-0.5">
                    {group.outlets.map((outlet) => (
                      <button
                        key={outlet}
                        type="button"
                        onClick={() => onSelectSource?.(outlet)}
                        className="group sidebar-row-hover flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-2 py-1.5 text-left active:translate-y-px"
                      >
                        <OutletMark medium source={outlet} />
                        <span className="min-w-0 flex-1 truncate text-[13px] font-medium">
                          {outlets[outlet]}
                        </span>
                        <ArrowUpRight
                          aria-hidden="true"
                          className="text-muted-foreground size-3.5 shrink-0 opacity-0 transition-opacity group-hover:text-inherit group-hover:opacity-100"
                        />
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 bottom-0 h-6 bg-linear-to-t from-[hsl(var(--background-alt))] to-transparent"
            />
          </div>
        </section>
      ) : null}

      <section className="surface-3d space-y-3 rounded-2xl! p-4">
        <div className="flex items-center gap-2.5">
          {all ? (
            <span className="orange-3d-surface grid size-9 shrink-0 place-items-center rounded-xl bg-linear-to-b from-[#ff9500] to-[#e65500] text-white">
              <Flame aria-hidden="true" className="size-4" />
            </span>
          ) : (
            <OutletMark source={selected} />
          )}
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-sm font-semibold">
              Popular on {name}
            </h2>
            {!hasRank && stories.length > 0 ? (
              <p
                className="text-muted-foreground mt-0.5 flex items-center gap-1 text-[11px] leading-tight"
                title="Showing feed order until activity arrives."
              >
                <Clock
                  aria-hidden="true"
                  className="size-3 shrink-0 text-orange-500/80"
                />
                <span>Showing feed order</span>
              </p>
            ) : null}
          </div>
          {topStories.length > 0 ? (
            <span className="chip-3d-raised shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold tabular-nums">
              {topStories.length}
            </span>
          ) : null}
        </div>

        {stories.length === 0 ? (
          <div className="well-3d flex flex-col items-center gap-2 rounded-xl px-3 py-5 text-center">
            <span className="chip-3d-raised text-muted-foreground flex size-8 items-center justify-center rounded-xl">
              <Flame aria-hidden="true" className="size-4" />
            </span>
            <p className="text-muted-foreground text-xs">
              No stories available.
            </p>
          </div>
        ) : null}

        {topStories.length > 0 ? (
          <div className="divide-border/50 divide-y">
            {topStories.map((story, index) => row(story, index, hasRank))}
          </div>
        ) : null}
      </section>
    </>
  );
}

const STAT_SKELETON_KEYS = ["stories", "sources", "opens"] as const;
const SOURCE_SKELETON_KEYS = [1, 2, 3, 4, 5, 6] as const;
const POPULAR_SKELETON_KEYS = [1, 2, 3, 4, 5] as const;

export function WorldSidebarSkeleton({
  showAllSources = false,
}: {
  showAllSources?: boolean;
} = {}) {
  return (
    <>
      <section
        aria-hidden="true"
        className="surface-3d space-y-4 rounded-2xl! p-4"
      >
        <div className="flex items-center gap-2.5">
          <Skeleton className="size-9 shrink-0 rounded-xl" />
          <Skeleton className="h-4 w-24 rounded-md" />
          <Skeleton className="ml-auto h-6 w-11 rounded-full" />
        </div>
        <div className="segmented-3d flex h-3.5 gap-0.5 rounded-full! p-[3px]">
          <Skeleton className="h-full flex-[3] rounded-full" />
          <Skeleton className="h-full flex-[1.5] rounded-full" />
          <Skeleton className="h-full flex-1 rounded-full" />
        </div>
        <div className="divide-border/60 divide-y">
          {STAT_SKELETON_KEYS.map((key) => (
            <div
              className="flex items-center justify-between gap-2 py-2.5 first:pt-0 last:pb-0"
              key={key}
            >
              <div className="flex items-center gap-2.5">
                <Skeleton className="size-4 rounded-md" />
                <Skeleton className="h-4 w-20 rounded-md" />
              </div>
              <Skeleton className="h-4 w-10 rounded-md" />
            </div>
          ))}
        </div>
      </section>

      {showAllSources ? (
        <section
          aria-hidden="true"
          className="surface-3d space-y-3 rounded-2xl! p-4"
        >
          <div className="flex items-center gap-2.5">
            <Skeleton className="size-9 shrink-0 rounded-xl" />
            <div className="min-w-0 flex-1 space-y-1">
              <Skeleton className="h-3.5 w-24 rounded-md" />
              <Skeleton className="h-2.5 w-28 rounded-md" />
            </div>
            <Skeleton className="h-5 w-8 shrink-0 rounded-full" />
          </div>
          <div className="space-y-1.5">
            <Skeleton className="mx-1 h-2.5 w-12 rounded-md" />
            {SOURCE_SKELETON_KEYS.map((item) => (
              <div className="flex items-center gap-2.5 px-1 py-1" key={item}>
                <Skeleton className="size-7 shrink-0 rounded-lg" />
                <Skeleton className="h-3.5 w-28 rounded-md" />
              </div>
            ))}
          </div>
        </section>
      ) : null}

      <section
        aria-hidden="true"
        className="surface-3d space-y-3 rounded-2xl! p-4"
      >
        <div className="flex items-center gap-2.5">
          <Skeleton className="size-9 shrink-0 rounded-xl" />
          <Skeleton className="h-4 w-32 rounded-md" />
          <Skeleton className="ml-auto h-5 w-7 rounded-full" />
        </div>
        <div className="divide-border/50 divide-y">
          {POPULAR_SKELETON_KEYS.map((rank) => (
            <div
              className="flex items-start gap-2.5 px-0.5 py-2.5 first:pt-2 last:pb-1"
              key={rank}
            >
              <Skeleton className="mt-0.5 size-6 shrink-0 rounded-lg" />
              <div className="min-w-0 flex-1 space-y-1.5">
                <Skeleton className="h-3.5 w-full rounded-md" />
                <Skeleton className="h-3.5 w-3/4 rounded-md" />
                <div className="flex items-center gap-1.5 pt-0.5">
                  <Skeleton className="size-4 rounded-md" />
                  <Skeleton className="h-3 w-20 rounded-md" />
                </div>
              </div>
              <Skeleton className="mt-0.5 size-7 shrink-0 rounded-full" />
            </div>
          ))}
        </div>
      </section>
    </>
  );
}
