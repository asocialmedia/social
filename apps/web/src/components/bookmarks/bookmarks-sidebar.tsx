"use client";

import { Bookmark, Clapperboard, Newspaper, Terminal } from "lucide-react";
import Link from "next/link";
import type React from "react";

import SearchField from "@/components/layouts/navigation/search-field";
import PostHistoryCard from "@/components/posts/views/post-history-card";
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

const BookmarksSidebar: React.FC<BookmarksSidebarProps> = ({
  gustBookmarkCount,
  hnBookmarkCount,
  postBookmarkCount,
}) => {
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
      label: "Hacker News",
      value: hnBookmarkCount,
      icon: Terminal,
      color: "text-muted-foreground",
      bar: "segment-3d",
    },
  ];
  return (
    <aside className="bg-background border-border/60 sticky top-0 z-30 hidden h-screen w-72 shrink-0 flex-col overflow-visible border-l px-2.5 pt-2.5 pb-6 xl:flex">
      <div className="shrink-0 pb-4">
        <SearchField />
      </div>
      <div className="hide-native-scrollbar flex flex-1 flex-col gap-4 overflow-y-auto">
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

        <PostHistoryCard mediaQuery="(min-width: 80rem)" />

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
      </div>
    </aside>
  );
};

export default BookmarksSidebar;
