import { Input } from "@asm/ui/shadui/input";
import {
  Check,
  Clock,
  Flame,
  History,
  MousePointerClick,
  Search,
  Shuffle,
  X,
} from "lucide-react";
import { useRef } from "react";

import { FeedSettingsMenu } from "@/components/home/feedview/feed-settings-menu";
import { cn } from "@/lib/utils";
import { worldSorts } from "@/lib/world/filters";
import type { WorldSort } from "@/lib/world/filters";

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

export function WorldSortMenu({
  sort,
  onSort,
}: {
  sort: WorldSort;
  onSort: (next: WorldSort) => void;
}) {
  return (
    <div className="mx-2 flex shrink-0">
      <FeedSettingsMenu
        label={`Sort World by ${sort}`}
        isCustomized={sort !== "Mixed"}
        onReset={() => onSort("Mixed")}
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
                  "focus-visible:ring-ring text-foreground flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-2.5 py-2 text-left focus-visible:ring-2 focus-visible:outline-none active:translate-y-px",
                  !active && "group sidebar-row-hover",
                  active && !filled && "surface-3d bg-card",
                  filled &&
                    "orange-3d-surface bg-linear-to-b from-[#ff9500] to-[#e65500] text-white"
                )}
                onClick={() => onSort(option)}
              >
                <span
                  className={cn(
                    "flex size-5 shrink-0 items-center justify-center",
                    !active && "text-muted-foreground group-hover:text-inherit"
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
                    className="size-4 shrink-0"
                    strokeWidth={3}
                  />
                )}
              </button>
            );
          })}
        </div>
      </FeedSettingsMenu>
    </div>
  );
}

export function WorldSearch({
  query,
  onSearch,
}: {
  query: string;
  onSearch: (value: string) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="relative shrink-0">
      <Search
        aria-hidden
        className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2"
      />
      <Input
        ref={input}
        aria-label="Search World"
        placeholder="Search World"
        className="h-10 pr-10 pl-9 text-base sm:text-sm"
        maxLength={160}
        value={query}
        onChange={(event) => onSearch(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            onSearch("");
          }
        }}
      />
      {query && (
        <button
          type="button"
          aria-label="Clear World search"
          className="text-muted-foreground hover:text-foreground absolute inset-y-0 right-0 grid w-10 place-items-center"
          onClick={() => {
            onSearch("");
            input.current?.focus();
          }}
        >
          <X className="size-4" />
        </button>
      )}
    </div>
  );
}
