import { ExternalLink, Flame, Globe } from "lucide-react";

import {
  APPLE_CARD_CLASS,
  ROW_HOVER_CLASS,
} from "@/components/home/sidebars/right/sidebar-styles";
import { cn, formatNumber } from "@/lib/utils";
import { outlets } from "@/lib/world/stories";
import type { Outlet, WorldStory } from "@/lib/world/stories";

import { OutletMark } from "./world-card";

interface SidebarProps {
  updated: number;
  selected: Outlet | "all";
  stories: WorldStory[];
  opens: Record<string, number>;
  onOpen: (story: WorldStory) => void;
}

export function WorldSidebar({
  updated,
  selected,
  stories,
  opens,
  onOpen,
}: SidebarProps) {
  const all = selected === "all";
  const hn = selected === "hackernews";
  const name = all ? "World" : outlets[selected];
  const mark = all ? (
    <Globe className="size-4 text-orange-500" />
  ) : (
    <OutletMark small source={selected} />
  );
  const score = (story: WorldStory) =>
    hn ? (story.points ?? 0) : (opens[story.key] ?? 0);
  const ranked = stories
    .filter((story) => score(story) > 0)
    .toSorted((a, b) => score(b) - score(a));
  const popular = ranked.length ? ranked : stories;
  const stats = {
    Stories: stories.length,
    ...(hn
      ? {
          Points: stories.reduce((sum, story) => sum + score(story), 0),
          Comments: stories.reduce(
            (sum, story) => sum + (story.comments ?? 0),
            0
          ),
        }
      : {
          ...(all
            ? { Sources: new Set(stories.map((story) => story.source)).size }
            : {
                "Last 24h": stories.filter(
                  (story) => story.published > updated - 86_400_000
                ).length,
              }),
          "Opens today": stories.reduce((sum, story) => sum + score(story), 0),
        }),
  };

  function row(story: WorldStory, showScore: boolean) {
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
        className={cn(ROW_HOVER_CLASS, "flex items-start gap-2 rounded-xl p-2")}
      >
        <span className="min-w-0 flex-1">
          <span className="line-clamp-2 text-sm font-medium wrap-anywhere">
            {story.title}
          </span>
          <span className="text-muted-foreground mt-1 flex flex-wrap items-center gap-1 text-xs">
            {showScore && (
              <>
                <Flame className="size-3 text-orange-500" />
                {formatNumber(score(story))} {hn ? "points" : openLabel}
              </>
            )}
            {all && (
              <span>
                {showScore && "· "}
                {outlets[story.source]}
              </span>
            )}
          </span>
        </span>
        <span className="text-muted-foreground mt-0.5 flex items-center gap-1 text-xs">
          Visit <ExternalLink className="size-3" />
        </span>
      </a>
    );
  }
  const heading =
    "flex items-center gap-2 px-2 pt-0.5 pb-2 text-sm font-semibold";
  return (
    <>
      <section className={APPLE_CARD_CLASS}>
        <h2 className={heading}>
          {mark}
          {name} Stats
        </h2>
        <dl className="grid grid-cols-3 gap-1.5">
          {Object.entries(stats).map(([label, value]) => (
            <div
              className="bg-foreground/3 flex flex-col-reverse items-center gap-1 rounded-xl py-2"
              key={label}
            >
              <dt className="text-muted-foreground text-xs">{label}</dt>
              <dd className="text-lg font-bold text-orange-500 tabular-nums">
                {formatNumber(value)}
              </dd>
            </div>
          ))}
        </dl>
      </section>
      <section className={APPLE_CARD_CLASS}>
        <h2 className={heading}>
          {mark}Popular on {name}
        </h2>
        {!ranked.length && (
          <p className="text-muted-foreground px-2 pb-1 text-xs">
            {stories.length
              ? "Showing feed order until activity arrives."
              : "No stories available."}
          </p>
        )}
        {popular.slice(0, 5).map((story) => row(story, ranked.length > 0))}
      </section>
    </>
  );
}
