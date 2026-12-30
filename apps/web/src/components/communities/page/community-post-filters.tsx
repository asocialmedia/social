"use client";

import {
  COMMUNITY_POST_RANGES,
  COMMUNITY_POST_RATINGS,
  COMMUNITY_POST_TYPES,
  communityPostFilterCount,
  readCommunityFeedSelection,
} from "@asm/db/communities";
import type { CommunityFeedSelection } from "@asm/db/communities";
import { Button } from "@asm/ui/shadui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@asm/ui/shadui/dialog";
import { Input } from "@asm/ui/shadui/input";
import { Label } from "@asm/ui/shadui/label";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@asm/ui/shadui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@asm/ui/shadui/select";
import {
  FileText,
  Filter,
  Image as ImageIcon,
  LayoutGrid,
  Link2,
  RotateCcw,
  Search,
  Video,
  Volume2,
  X,
} from "lucide-react";
import { useId, useState } from "react";

import { cn } from "@/lib/utils";

const POST_TYPE_ICONS: Record<
  CommunityFeedSelection["type"],
  typeof LayoutGrid
> = {
  all: LayoutGrid,
  audio: Volume2,
  images: ImageIcon,
  links: Link2,
  text: FileText,
  videos: Video,
};

const SHORT_TYPE_LABELS: Record<CommunityFeedSelection["type"], string> = {
  all: "All",
  audio: "Audio",
  images: "Images",
  links: "Links",
  text: "Text",
  videos: "Videos",
};

export function formatCombinedSearch(query: string, author: string) {
  return [author ? `@${author}` : "", query].filter(Boolean).join(" ");
}

export function parseCombinedSearch(raw: string): {
  author: string;
  query: string;
} {
  // Match a standalone @handle token so email addresses stay plain search text.
  const match = /(?:^|\s)@(?<author>[A-Za-z0-9._-]{1,64})(?=\s|$)/u.exec(raw);
  if (!match) {
    return { author: "", query: raw.trim().slice(0, 120) };
  }
  const author = match.groups?.author ?? "";
  const withoutAuthor =
    raw.slice(0, match.index) + raw.slice(match.index + match[0].length);
  return {
    author,
    query: withoutAuthor.replaceAll(/\s+/gu, " ").trim().slice(0, 120),
  };
}

export function CommunityPostSearchBar({
  className,
  id,
  inputClassName,
  onChange,
  onClear,
  value,
}: {
  className?: string;
  id?: string;
  inputClassName?: string;
  onChange: (value: string) => void;
  onClear?: () => void;
  value: string;
}) {
  return (
    <div className={cn("relative w-full", className)}>
      <Label className="sr-only" htmlFor={id}>
        Search posts or @username
      </Label>
      <Search
        aria-hidden="true"
        className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2"
      />
      <Input
        id={id}
        value={value}
        maxLength={186}
        placeholder="Search posts or @username"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        className={cn(
          "premium-input h-9 w-full rounded-xl pl-8 text-xs focus-visible:ring-0 focus-visible:outline-none",
          value ? "pr-8" : "pr-3",
          inputClassName
        )}
        onChange={(event) => onChange(event.target.value)}
      />
      {value ? (
        <button
          type="button"
          className="text-muted-foreground hover:text-foreground absolute top-1/2 right-2 flex size-5 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full transition-colors"
          aria-label="Clear search"
          onClick={() => (onClear ? onClear() : onChange(""))}
        >
          <X aria-hidden="true" className="size-3" />
        </button>
      ) : null}
    </div>
  );
}

export default function CommunityPostFilters({
  selection,
  onChange,
  onOpenChange,
  sidebar = false,
  searchText,
  onSearchTextChange,
}: {
  sidebar?: boolean;
  onOpenChange?: (open: boolean) => void;
  onSearchTextChange: (value: string) => void;
  searchText: string;
  selection: CommunityFeedSelection;
  onChange: (selection: CommunityFeedSelection) => void;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(selection);
  const id = useId();
  const parsedSearch = parseCombinedSearch(searchText);
  const count = communityPostFilterCount(selection);
  const draftCount = communityPostFilterCount({ ...draft, ...parsedSearch });
  const changeOpen = (value: boolean) => {
    setOpen(value);
    onOpenChange?.(value);
  };
  const handleOpenChange = (value: boolean) => {
    if (value) {
      setDraft(selection);
    }
    changeOpen(value);
  };
  const trigger = sidebar ? (
    <button
      type="button"
      className="pill-3d-hover text-muted-foreground mb-0.5 flex h-10 w-full items-center gap-2.5 rounded-xl px-2.5 text-[13px] font-medium"
    >
      <Filter aria-hidden className="size-4" /> Filters
      {count ? (
        <span className="chip-3d ml-auto rounded-full px-2 text-xs tabular-nums">
          {count} active
        </span>
      ) : null}
    </button>
  ) : (
    <button
      type="button"
      className={cn(
        "relative flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-full transition-all active:translate-y-px",
        count > 0
          ? "orange-3d-surface bg-linear-to-b from-[#ff9500] to-[#e65500] text-white"
          : "icon-btn-3d"
      )}
      aria-label={`Filter community posts${count ? `, ${count} active` : ""}`}
      title="Filter posts"
    >
      <Filter aria-hidden="true" className="size-4" />
      {count ? (
        <span className="border-background absolute -top-0.5 -right-0.5 inline-flex size-4 items-center justify-center rounded-full border bg-white text-[10px] font-bold text-[#c2410c] tabular-nums shadow-xs">
          {count}
        </span>
      ) : null}
    </button>
  );
  const resetDraft = () => {
    setDraft({
      ...readCommunityFeedSelection(new URLSearchParams()),
      sort: selection.sort,
    });
    onSearchTextChange("");
  };
  const form = (
    <form
      className="space-y-3.5"
      onSubmit={(event) => {
        event.preventDefault();
        onChange(
          readCommunityFeedSelection(
            new URLSearchParams({
              ...draft,
              author: parsedSearch.author,
              q: parsedSearch.query,
            })
          )
        );
        changeOpen(false);
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Filter
            aria-hidden="true"
            className="text-muted-foreground size-3.5"
          />
          <h2 className="text-sm font-semibold">Filters</h2>
        </div>
        <div className="flex items-center gap-1.5">
          {draftCount > 0 ? (
            <button
              type="button"
              onClick={resetDraft}
              className="text-muted-foreground hover:text-foreground inline-flex cursor-pointer items-center gap-1 rounded-full px-2 py-1 text-xs font-medium transition-colors"
            >
              <RotateCcw aria-hidden="true" className="size-3" />
              Reset
            </button>
          ) : null}
          <button
            type="button"
            className="icon-btn-3d flex size-7 shrink-0 items-center justify-center rounded-full active:translate-y-px"
            aria-label="Close filters"
            onClick={() => changeOpen(false)}
          >
            <X aria-hidden="true" className="size-3.5" />
          </button>
        </div>
      </div>

      {sidebar ? (
        <CommunityPostSearchBar
          id={`${id}-search`}
          value={searchText}
          onChange={onSearchTextChange}
        />
      ) : null}

      <fieldset>
        <legend className="sr-only">Post type</legend>
        <div className="segmented-3d grid grid-cols-3 gap-1 rounded-xl! p-1">
          {COMMUNITY_POST_TYPES.map((item) => {
            const Icon = POST_TYPE_ICONS[item.value];
            const active = draft.type === item.value;
            return (
              <button
                key={item.value}
                type="button"
                className={cn(
                  "flex cursor-pointer items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-xs leading-none transition-all",
                  active
                    ? "orange-3d-surface bg-linear-to-b from-[#ff9500] to-[#e65500] font-semibold text-white"
                    : "text-muted-foreground hover:text-foreground font-medium"
                )}
                aria-label={item.label}
                aria-pressed={active}
                title={item.label}
                onClick={() => setDraft({ ...draft, type: item.value })}
              >
                <Icon aria-hidden="true" className="size-3.5 shrink-0" />
                <span>{SHORT_TYPE_LABELS[item.value]}</span>
              </button>
            );
          })}
        </div>
      </fieldset>

      <div className="grid grid-cols-2 gap-2">
        <div className="space-y-1">
          <Label
            className="text-muted-foreground text-[11px] font-medium"
            htmlFor={`${id}-range`}
          >
            Posted
          </Label>
          <Select
            value={draft.range}
            onValueChange={(value) =>
              setDraft({
                ...draft,
                range: readCommunityFeedSelection(
                  new URLSearchParams({ range: value })
                ).range,
              })
            }
          >
            <SelectTrigger
              className="h-9 rounded-xl px-2.5 text-xs"
              id={`${id}-range`}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="z-[80]">
              {COMMUNITY_POST_RANGES.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1">
          <Label
            className="text-muted-foreground text-[11px] font-medium"
            htmlFor={`${id}-rating`}
          >
            Rating
          </Label>
          <Select
            value={draft.rating}
            onValueChange={(value) =>
              setDraft({
                ...draft,
                rating: readCommunityFeedSelection(
                  new URLSearchParams({ rating: value })
                ).rating,
              })
            }
          >
            <SelectTrigger
              className="h-9 rounded-xl px-2.5 text-xs"
              id={`${id}-rating`}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="z-[80]">
              {COMMUNITY_POST_RATINGS.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      <Button
        type="submit"
        variant="premium"
        className="h-9 w-full rounded-xl! text-xs! font-semibold"
      >
        Show posts
      </Button>
    </form>
  );
  if (sidebar) {
    return (
      <Dialog open={open} onOpenChange={handleOpenChange}>
        <DialogTrigger asChild>{trigger}</DialogTrigger>
        <DialogContent
          className="max-h-[90dvh] overflow-y-auto rounded-2xl! p-4"
          showCloseButton={false}
        >
          <DialogTitle className="sr-only">Community post filters</DialogTitle>
          <DialogDescription className="sr-only">
            Choose post types, dates, ratings, words and an author.
          </DialogDescription>
          {form}
        </DialogContent>
      </Dialog>
    );
  }
  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent
        align="end"
        collisionPadding={12}
        className="max-h-[var(--radix-popover-content-available-height)] w-[min(23.5rem,calc(100vw-1.5rem))] overflow-y-auto rounded-2xl! p-3.5"
        aria-label="Community post filters"
      >
        {form}
      </PopoverContent>
    </Popover>
  );
}

export function CommunityPostFilterSummary({
  selection,
  onChange,
}: {
  selection: CommunityFeedSelection;
  onChange: (selection: CommunityFeedSelection) => void;
}) {
  if (!communityPostFilterCount(selection)) {
    return null;
  }
  const items = [
    {
      active: selection.type !== "all",
      key: "type",
      label: COMMUNITY_POST_TYPES.find((item) => item.value === selection.type)
        ?.label,
    },
    {
      active: selection.range !== "all",
      key: "range",
      label: COMMUNITY_POST_RANGES.find(
        (item) => item.value === selection.range
      )?.label,
    },
    {
      active: selection.rating !== "all",
      key: "rating",
      label: COMMUNITY_POST_RATINGS.find(
        (item) => item.value === selection.rating
      )?.label,
    },
    {
      active: Boolean(selection.query),
      key: "query",
      label: `“${selection.query}”`,
    },
    {
      active: Boolean(selection.author),
      key: "author",
      label: `@${selection.author}`,
    },
  ] as const;
  return (
    <div
      className="border-border/60 flex flex-wrap items-center gap-2 border-b px-3 py-2"
      aria-label="Active post filters"
    >
      {items
        .filter((item) => item.active)
        .map((item) => (
          <Button
            key={item.key}
            variant="surface"
            className="h-8 max-w-full gap-1.5 px-3 text-xs font-medium"
            aria-label={`Remove ${item.label} filter`}
            onClick={() =>
              onChange({
                ...selection,
                [item.key]:
                  item.key === "query" || item.key === "author" ? "" : "all",
              })
            }
          >
            <span className="truncate">{item.label}</span>
            <X className="size-3!" />
          </Button>
        ))}
      <Button
        variant="ghost"
        className="h-8 px-2.5 text-xs"
        onClick={() =>
          onChange({
            ...readCommunityFeedSelection(new URLSearchParams()),
            sort: selection.sort,
          })
        }
      >
        Clear filters
      </Button>
    </div>
  );
}
