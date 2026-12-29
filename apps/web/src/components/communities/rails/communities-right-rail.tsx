"use client";

import type { CommunityData } from "@asm/db";
import { COMMUNITY_DISCOVERY_CATEGORIES } from "@asm/db/communities";
import {
  lemmyActiveCategory,
  lemmyPath,
  lemmyDiscoverySections,
} from "@asm/protocols/contracts";
import type { LemmyCommunity } from "@asm/protocols/contracts";
import {
  useCommunityHistory,
  useNativePostPreviews,
  visibleCommunityHistory,
} from "@asm/ui/lib/community-history";
import {
  Sheet,
  SheetClose,
  SheetTitle,
  SheetTrigger,
} from "@asm/ui/shadui/sheet";
import { formatDistanceToNow } from "date-fns";
import { Clock, Flame, PanelRight, TrendingUp, Users, X } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import Link from "next/link";
import { useState, useSyncExternalStore } from "react";
import type React from "react";

import CommunityAvatar from "@/components/communities/card/community-avatar";
import { lemmyImage } from "@/components/communities/lemmy/community";
import SearchField from "@/components/layouts/navigation/search-field";
import SidebarRevealContent from "@/components/layouts/navigation/sidebar-reveal-content";
import { useMediaQuery } from "@/hooks/use-media-query";
import { useSidebarSwipe } from "@/hooks/use-sidebar-swipe";
import type { CommunitySidebarPayload } from "@/lib/communities/client";
import { formatNumber } from "@/lib/utils";

function readPreviews(path: string, signal: AbortSignal) {
  return fetch(path, { cache: "no-store", signal });
}

function watchVisibility(changed: () => void) {
  document.addEventListener("visibilitychange", changed);
  return () => document.removeEventListener("visibilitychange", changed);
}

interface CommunitiesRightRailProps {
  auras: Record<string, number>;
  onSelectCategory: (key: string) => void;
  sidebar?: CommunitySidebarPayload;
  directory: LemmyCommunity[];
  scope: string;
  viewer?: string;
  host?: HTMLDivElement | null;
  compact?: boolean;
}

// Module-scope fallback so the default prop keeps a stable identity.
const EMPTY_SIDEBAR: CommunitySidebarPayload = {
  activeCategory: null,
  popular: [],
  recentVisits: [],
  topByAura: [],
};

// A leading panel icon. `fillable` mirrors the sidebar nav's flag: silhouette
// icons (users, flame) fill cleanly as a solid mark, while glyphs built from a
// closed shape plus detail (clock's circle and hands) turn into a solid blob
// the moment they take a fill, so they stay stroke-only.
function PanelIcon({
  fillable = false,
  icon: Icon,
}: {
  fillable?: boolean;
  icon: LucideIcon;
}) {
  return (
    <Icon
      aria-hidden="true"
      className="text-primary size-4 shrink-0"
      fill={fillable ? "currentColor" : "none"}
    />
  );
}

// One rail row: the community mark, its name, and a right-aligned metric -
// the number a reader scans for, with the identity leading on the left.
function CommunityRow({
  community,
  trailing,
}: {
  community: CommunityData | LemmyCommunity;
  trailing: React.ReactNode;
}) {
  const remote = "handle" in community;
  const icon = remote && !community.nsfw ? lemmyImage(community.icon) : null;
  const name = remote ? community.title : community.name;
  return (
    <Link
      className="sidebar-row-hover flex items-center gap-2.5 rounded-xl px-2 py-1.5"
      prefetch={false}
      href={
        remote ? lemmyPath("community", community.ref) : `/a/${community.slug}`
      }
    >
      <CommunityAvatar
        accentColor={remote ? "ember" : community.accentColor}
        avatarUrl={remote ? icon : community.avatarUrl}
        className="size-8"
        name={name}
        slug={remote ? community.id : community.slug}
      />
      <span className="min-w-0 flex-1">
        <span className="text-foreground block truncate text-sm font-medium">
          {name}
        </span>
        <span className="text-muted-foreground block truncate text-xs">
          {remote ? community.handle : `a/${community.slug}`}
        </span>
      </span>
      {trailing}
    </Link>
  );
}

// One rail panel: an icon, a heading, and its rows. Hidden entirely when empty
// so a heading never sits over blank space.
function CommunityListCard({
  fillable,
  icon,
  title,
  children,
  count,
}: {
  children: React.ReactNode;
  count: number;
  fillable?: boolean;
  icon: LucideIcon;
  title: string;
}) {
  if (count === 0) {
    return null;
  }
  return (
    <div className="sidebar-subcard rounded-2xl p-2">
      <div className="flex items-center gap-2 px-2 pt-1 pb-2">
        <PanelIcon fillable={fillable} icon={icon} />
        <h2 className="text-foreground flex-1 text-sm font-semibold">
          {title}
        </h2>
      </div>
      <ul className="flex flex-col gap-0.5">{children}</ul>
    </div>
  );
}

// A right-aligned metric: a small icon and a value, matching the community
// card's stat row so the two read as one system.
function RowMetric({
  icon: Icon,
  label,
  value,
}: {
  icon?: LucideIcon;
  label: string;
  value: string;
}) {
  return (
    <span className="flex shrink-0 items-center gap-1 text-xs">
      {Icon ? (
        <Icon
          aria-hidden="true"
          className="text-primary size-3.5"
          fill="currentColor"
        />
      ) : null}
      <span className="text-foreground font-semibold tabular-nums">
        {value}
      </span>
      <span className="sr-only">{label}</span>
    </span>
  );
}

export default function CommunitiesRightRail({
  auras,
  onSelectCategory,
  sidebar,
  directory,
  viewer,
  scope,
  host = null,
  compact = false,
}: CommunitiesRightRailProps) {
  const [open, setOpen] = useState(false);
  const history = useCommunityHistory(viewer);
  const wide = useMediaQuery("(min-width: 80rem)");
  useSidebarSwipe(compact && !wide ? host : null, "right", setOpen);
  const visible = useSyncExternalStore(
    watchVisibility,
    () => document.visibilityState === "visible",
    () => false
  );
  const previews = useNativePostPreviews(
    history,
    scope,
    Boolean(sidebar) && visible && (compact ? open : wide),
    readPreviews
  );
  const recent = visibleCommunityHistory(history, directory, scope, previews);
  const { activeCategory, popular, recentVisits, topByAura } =
    sidebar ?? EMPTY_SIDEBAR;
  const remotePopular = lemmyDiscoverySections(directory).popular.slice(0, 3);
  const visits = [...recentVisits, ...recent.communities]
    .toSorted(
      (a, b) =>
        new Date(b.visitedAt).getTime() - new Date(a.visitedAt).getTime()
    )
    .slice(0, 6);
  const categories = [
    { source: "ASM", category: activeCategory },
    {
      source: "Lemmy",
      category: lemmyActiveCategory(directory, COMMUNITY_DISCOVERY_CATEGORIES),
    },
  ];
  const cards = (
    <>
      <CommunityListCard
        count={popular.length + remotePopular.length}
        fillable
        icon={Users}
        title="Popular communities"
      >
        {[...popular, ...remotePopular].map((community) => (
          <li key={community.id}>
            <CommunityRow
              community={community}
              trailing={
                <RowMetric
                  icon={Users}
                  label={"subscribers" in community ? "subscribers" : "members"}
                  value={formatNumber(
                    "subscribers" in community
                      ? community.subscribers
                      : community._count.members
                  )}
                />
              }
            />
          </li>
        ))}
      </CommunityListCard>

      {/* Highest-aura rank: the community's own output, so the metric is the
          same aura the cards and profiles show. */}
      <CommunityListCard
        count={topByAura.length}
        fillable
        icon={Flame}
        title="Top by aura"
      >
        {topByAura.map((community) => (
          <li key={community.id}>
            <CommunityRow
              community={community}
              trailing={
                <RowMetric
                  icon={Flame}
                  label="aura"
                  value={formatNumber(auras[community.id] ?? 0)}
                />
              }
            />
          </li>
        ))}
      </CommunityListCard>

      {/* Most active category: a filter shortcut, so it routes back into the
          grid rather than to a community. */}
      {categories.some((row) => row.category) ? (
        <div className="sidebar-subcard rounded-2xl p-2">
          <div className="flex items-center gap-2 px-2 pt-1 pb-2">
            <PanelIcon icon={TrendingUp} />
            <h2 className="text-foreground flex-1 text-sm font-semibold">
              Most active category
            </h2>
          </div>
          {categories.map(
            ({ category, source }) =>
              category && (
                <button
                  key={source}
                  className="sidebar-row-hover flex w-full items-center gap-2.5 rounded-xl px-2 py-2 text-left"
                  onClick={() => {
                    setOpen(false);
                    onSelectCategory(category.key);
                  }}
                  type="button"
                >
                  <span className="bg-primary/10 flex size-8 shrink-0 items-center justify-center rounded-xl">
                    <TrendingUp
                      aria-hidden="true"
                      className="text-primary size-4"
                      fill="none"
                    />
                  </span>
                  <span className="text-foreground min-w-0 flex-1 truncate text-sm font-medium">
                    {category.label}
                    <span className="text-muted-foreground block text-xs">
                      {source}
                    </span>
                  </span>
                  <RowMetric
                    label="posts"
                    value={formatNumber(category.count)}
                  />
                </button>
              )
          )}
        </div>
      ) : null}

      {/* The viewer's own trail, each row stamped with how long ago. Absent for
          guests and first-time visitors. */}
      <CommunityListCard
        count={visits.length}
        icon={Clock}
        title="Recently visited"
      >
        {visits.map((visit) => (
          <li key={visit.community.id}>
            <CommunityRow
              community={visit.community}
              trailing={
                <span className="text-muted-foreground shrink-0 text-xs whitespace-nowrap">
                  {formatDistanceToNow(new Date(visit.visitedAt), {
                    addSuffix: true,
                  })}
                </span>
              }
            />
          </li>
        ))}
      </CommunityListCard>
      <CommunityListCard
        count={recent.posts.length}
        icon={Clock}
        title="Recently viewed posts"
      >
        {recent.posts.map(({ id, title, label, target }) => (
          <li key={id}>
            <Link
              className="sidebar-row-hover block min-w-0 rounded-xl px-2 py-1.5"
              href={
                target.source === "ASM"
                  ? `/a/${target.slug}/posts/${id}`
                  : lemmyPath("post", target.ref)
              }
              prefetch={false}
            >
              <span className="text-foreground line-clamp-2 text-sm font-medium wrap-anywhere">
                {title}
              </span>
              <span className="text-muted-foreground block truncate text-xs">
                {label}
              </span>
            </Link>
          </li>
        ))}
      </CommunityListCard>
    </>
  );
  if (compact) {
    return (
      <Sheet open={open && !wide} onOpenChange={setOpen}>
        <SheetTrigger asChild>
          <button
            type="button"
            aria-label="Community stats and history"
            className="icon-btn-3d flex size-9 items-center justify-center xl:hidden"
          >
            <PanelRight className="size-4" aria-hidden />
          </button>
        </SheetTrigger>
        <SidebarRevealContent
          side="right"
          host={host}
          aria-describedby={undefined}
        >
          <SheetTitle className="sr-only">
            Community stats and history
          </SheetTitle>
          <div className="flex shrink-0 items-center gap-2 px-3 py-3">
            <SearchField
              placeholder="Search"
              onAfterSearch={() => setOpen(false)}
            />
            <SheetClose
              aria-label="Close"
              className="icon-btn-3d flex size-10 shrink-0 items-center justify-center"
            >
              <X className="size-4" />
            </SheetClose>
          </div>
          <div className="hide-native-scrollbar flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain px-3 pt-1 pb-[calc(env(safe-area-inset-bottom)+1rem)] [&>*]:shrink-0">
            {cards}
          </div>
        </SidebarRevealContent>
      </Sheet>
    );
  }
  return (
    <aside className="hide-native-scrollbar bg-background border-border/60 sticky top-0 z-30 hidden h-screen w-72 shrink-0 flex-col gap-3 overflow-y-auto border-l px-3 pt-3 pb-6 xl:flex [&>*]:shrink-0">
      <SearchField />
      {cards}
    </aside>
  );
}
