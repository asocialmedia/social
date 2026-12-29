"use client";

import { Bookmark, Clapperboard, Newspaper, Globe } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { RightSidebarDrawer } from "@/components/layouts/navigation/right-sidebar-drawer";
import SearchField from "@/components/layouts/navigation/search-field";
import PostHistoryCard from "@/components/posts/views/post-history-card";
import { useMediaQuery } from "@/hooks/use-media-query";
import { useSidebarSwipe } from "@/hooks/use-sidebar-swipe";
import { formatNumber } from "@/lib/utils";

const COPYRIGHT_YEAR = new Date().getFullYear();

const FOOTER_LINKS = [
  { href: "/toc", label: "Terms" },
  { href: "/privacy", label: "Privacy" },
  { href: "https://x.com/parazeeknova", label: "Twitter" },
  { href: "https://github.com/asocialmedia/social", label: "Github" },
  { href: "/support", label: "Support" },
];

interface BookmarksSidebarProps {
  gustBookmarkCount: number;
  hnBookmarkCount: number;
  postBookmarkCount: number;
}

function BookmarkCards({
  gustBookmarkCount,
  hnBookmarkCount,
  postBookmarkCount,
  compact = false,
}: BookmarksSidebarProps & { compact?: boolean }) {
  const totalBookmarks =
    postBookmarkCount + gustBookmarkCount + hnBookmarkCount;

  const categories = [
    {
      label: "Fleets",
      value: postBookmarkCount,
      icon: Newspaper,
      color: "text-orange-500",
      bar: "segment-3d-orange",
    },
    {
      label: "Gusts",
      value: gustBookmarkCount,
      icon: Clapperboard,
      color: "text-sky-500",
      bar: "segment-3d-bluesky",
    },
    {
      label: "World",
      value: hnBookmarkCount,
      icon: Globe,
      color: "text-muted-foreground",
      bar: "segment-3d",
    },
  ];
  return (
    <>
      <section className="surface-3d space-y-4 rounded-2xl! p-4">
        <div className="flex items-center gap-2.5">
          <span className="orange-3d-surface grid size-9 place-items-center rounded-xl bg-linear-to-b from-[#ff9500] to-[#e65500] text-white">
            <Bookmark aria-hidden className="size-4" fill="currentColor" />
          </span>
          <h2 className="flex-1 text-sm font-semibold">Your Bookmarks</h2>
          <span
            className="chip-3d-raised rounded-full px-2.5 py-1 text-xs font-bold tabular-nums"
            title={String(totalBookmarks)}
          >
            <span className="sr-only">Total </span>
            {formatNumber(totalBookmarks)}
          </span>
        </div>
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
        <dl className="divide-border/60 divide-y">
          {categories.map(({ label, value, icon: Icon, color }) => (
            <div
              key={label}
              className="flex items-center justify-between gap-2 py-2.5 first:pt-0 last:pb-0"
            >
              <dt className="flex items-center gap-2.5 text-sm">
                <Icon aria-hidden className={`size-4 ${color}`} />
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

      <PostHistoryCard
        mediaQuery={compact ? undefined : "(min-width: 80rem)"}
      />

      <footer className="text-muted-foreground flex flex-wrap gap-x-3 gap-y-1 px-3 pt-1 text-xs">
        <span>© {COPYRIGHT_YEAR} asocialmedia</span>
        {FOOTER_LINKS.map(({ href, label }) => (
          <Link
            className="hover:text-foreground transition-colors"
            href={href}
            key={label}
            target={href.startsWith("http") ? "_blank" : undefined}
          >
            {label}
          </Link>
        ))}
      </footer>
    </>
  );
}

export function BookmarksDrawer({
  host,
  ...counts
}: BookmarksSidebarProps & { host: HTMLDivElement | null }) {
  const [open, setOpen] = useState(false);
  const wide = useMediaQuery("(min-width: 80rem)");
  useSidebarSwipe(wide ? null : host, "right", setOpen);
  return (
    <RightSidebarDrawer
      host={host}
      open={open && !wide}
      setOpen={setOpen}
      title="Bookmark stats and history"
    >
      <BookmarkCards compact {...counts} />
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
