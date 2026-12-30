"use client";

import { Bookmark, Clapperboard, Newspaper, Globe } from "lucide-react";
import { useState } from "react";

import { RightSidebarDrawer } from "@/components/layouts/navigation/right-sidebar-drawer";
import SearchField from "@/components/layouts/navigation/search-field";
import SidebarFooterLinks from "@/components/layouts/shell/sidebar-footer-links";
import PostHistoryCard from "@/components/posts/views/post-history-card";
import { useMediaQuery } from "@/hooks/use-media-query";
import { useSidebarSwipe } from "@/hooks/use-sidebar-swipe";
import { formatNumber } from "@/lib/utils";

type BookmarkCategory = "posts" | "gusts" | "world" | "lemmy";

interface CategoryNavigation {
  activeTab: string;
  onSelect: (tab: BookmarkCategory) => void;
}

interface BookmarksSidebarProps {
  gustBookmarkCount: number;
  hnBookmarkCount: number;
  lemmyBookmarkCount: number;
  postBookmarkCount: number;
}

function BookmarkHeading({
  total,
  compact,
}: {
  total: number;
  compact?: boolean;
}) {
  return (
    <div className="flex min-w-0 flex-1 items-center gap-2.5">
      <span className="orange-3d-surface grid size-9 shrink-0 place-items-center rounded-xl bg-linear-to-b from-[#ff9500] to-[#e65500] text-white">
        <Bookmark aria-hidden className="size-4" fill="currentColor" />
      </span>
      <div className="flex-1">
        <h2 className="text-sm font-semibold">Your Bookmarks</h2>
        {compact ? (
          <p className="text-muted-foreground text-xs tabular-nums">
            {total.toLocaleString()} saved
          </p>
        ) : null}
      </div>
      {compact ? null : (
        <span
          className="chip-3d-raised rounded-full px-2.5 py-1 text-xs font-bold tabular-nums"
          title={String(total)}
        >
          <span className="sr-only">Total </span>
          {formatNumber(total)}
        </span>
      )}
    </div>
  );
}

function BookmarkCards({
  gustBookmarkCount,
  hnBookmarkCount,
  lemmyBookmarkCount,
  postBookmarkCount,
  navigation,
}: BookmarksSidebarProps & { navigation?: CategoryNavigation }) {
  const totalBookmarks =
    postBookmarkCount +
    gustBookmarkCount +
    hnBookmarkCount +
    lemmyBookmarkCount;

  const categories = [
    {
      label: "Fleets",
      tab: "posts",
      value: postBookmarkCount,
      icon: Newspaper,
      color: "text-orange-500",
      bar: "segment-3d-orange",
    },
    {
      label: "Gusts",
      tab: "gusts",
      value: gustBookmarkCount,
      icon: Clapperboard,
      color: "text-sky-500",
      bar: "segment-3d-bluesky",
    },
    {
      label: "Lemmy",
      tab: "lemmy",
      value: lemmyBookmarkCount,
      icon: Bookmark,
      color: "text-violet-500",
      bar: "segment-3d bg-violet-500",
    },
    {
      label: "World",
      tab: "world",
      value: hnBookmarkCount,
      icon: Globe,
      color: "text-muted-foreground",
      bar: "segment-3d",
    },
  ] as const;
  return (
    <>
      <section
        aria-label="Saved by category"
        className="surface-3d space-y-3 rounded-2xl! p-3 xl:space-y-4 xl:p-4"
      >
        {navigation ? null : <BookmarkHeading total={totalBookmarks} />}
        {totalBookmarks > 0 ? (
          <div
            className="segmented-3d flex h-3.5 gap-0.5 rounded-full! p-[3px]"
            aria-hidden
          >
            {categories
              .filter((item) => item.value > 0)
              .map((item) => (
                <span
                  key={item.label}
                  style={{ flex: item.value }}
                  className={`${item.bar} rounded-full`}
                />
              ))}
          </div>
        ) : null}
        <div className="xl:divide-border/60 flex flex-col gap-1 xl:gap-0 xl:divide-y">
          {categories.map(({ label, tab, value, icon: Icon, color }) => {
            const row = (
              <>
                <Icon aria-hidden className={`size-4 ${color}`} />
                <span className="flex-1 text-left text-sm">{label}</span>
                <span
                  title={String(value)}
                  className="text-sm font-semibold tabular-nums"
                >
                  {formatNumber(value)}
                </span>
              </>
            );
            return navigation ? (
              <button
                type="button"
                key={tab}
                aria-current={navigation.activeTab === tab ? "true" : undefined}
                onClick={() => navigation.onSelect(tab)}
                className={`flex min-h-11 items-center gap-2.5 rounded-xl! px-2.5 ${navigation.activeTab === tab ? "btn-3d-surface" : "pill-3d-hover"}`}
              >
                {row}
              </button>
            ) : (
              <div
                key={tab}
                className="flex items-center gap-2.5 py-2.5 first:pt-0 last:pb-0"
              >
                {row}
              </div>
            );
          })}
        </div>
      </section>

      <PostHistoryCard
        mediaQuery={navigation ? undefined : "(min-width: 80rem)"}
      />

      <SidebarFooterLinks />
    </>
  );
}

export function BookmarksDrawer({
  host,
  activeTab,
  onSelect,
  ...counts
}: BookmarksSidebarProps &
  CategoryNavigation & { host: HTMLDivElement | null }) {
  const [open, setOpen] = useState(false);
  const wide = useMediaQuery("(min-width: 80rem)");
  if (wide && open) {
    setOpen(false);
  }
  useSidebarSwipe(wide ? null : host, "right", setOpen);
  const total =
    counts.postBookmarkCount +
    counts.gustBookmarkCount +
    counts.hnBookmarkCount +
    counts.lemmyBookmarkCount;
  return (
    <RightSidebarDrawer
      host={host}
      header={<BookmarkHeading total={total} compact />}
      open={open}
      setOpen={setOpen}
      title="Bookmark stats and history"
    >
      <BookmarkCards
        {...counts}
        navigation={{
          activeTab,
          onSelect: (tab) => {
            setOpen(false);
            onSelect(tab);
          },
        }}
      />
    </RightSidebarDrawer>
  );
}

function BookmarksSidebar(counts: BookmarksSidebarProps) {
  return (
    <aside className="hide-native-scrollbar bg-background border-border/60 sticky top-0 z-30 hidden h-dvh w-72 shrink-0 flex-col gap-4 overflow-y-auto border-l px-3 pt-3 pb-6 xl:flex [&>*]:shrink-0">
      <SearchField />
      <BookmarkCards {...counts} />
    </aside>
  );
}
export default BookmarksSidebar;
