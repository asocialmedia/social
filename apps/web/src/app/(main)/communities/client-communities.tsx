"use client";

import type { CommunityData } from "@asm/db";
import {
  COMMUNITY_DISCOVERY_CATEGORIES,
  COMMUNITY_MAX_OWNED,
} from "@asm/db/communities";
import { filterLemmyDirectory } from "@asm/protocols/contracts";
import type { LemmyCommunity } from "@asm/protocols/contracts";
import bannerAsm from "@assets/banner-asm.png";
import noSearchImage from "@assets/general/nosearch.png";
import zephImage from "@assets/zeph.png";
import {
  FileText,
  Flame,
  LayoutGrid,
  Search,
  UserRound,
  Users,
  X,
  Zap,
} from "lucide-react";
import Image from "next/image";
import { useCallback, useEffect, useRef, useState } from "react";

import { useSession } from "@/app/(main)/session-provider";
import CommunityCard from "@/components/communities/card/community-card";
import {
  CommunityCreateButton,
  CommunityCreationInfo,
} from "@/components/communities/create/community-create-button";
import CreateCommunityDialog from "@/components/communities/create/create-community-dialog";
import {
  LemmyCommunityCard,
  CommunityNotice,
  CommunitySegments,
} from "@/components/communities/lemmy/community";
import {
  communityRows,
  communitySources,
} from "@/components/communities/lemmy/directory";
import type { CommunitySource } from "@/components/communities/lemmy/directory";
import { useLemmyDirectory } from "@/components/communities/lemmy/queries";
import CommunitiesRightRail from "@/components/communities/rails/communities-right-rail";
import CommunityRail from "@/components/communities/rails/community-rail";
import InfiniteScrollContainer from "@/components/layouts/feed/infinite-scroll-container";
import MobileBottomNav from "@/components/layouts/navigation/mobile/mobile-bottom-nav";
import MobileTopBar from "@/components/layouts/navigation/mobile/mobile-top-bar";
import { CollapsibleTopBar } from "@/components/layouts/shell/collapsible-top-bar";
import CommunitiesPageSkeleton from "@/components/layouts/skeletons/communities-page-skeleton";
import { useRequireAuth } from "@/hooks/auth/use-require-auth";
import useDebounce from "@/hooks/use-debounce";
import { useHideOnScroll } from "@/hooks/use-hide-on-scroll";
import {
  useCommunityCreationQuotaQuery,
  useInfiniteCommunitiesQuery,
} from "@/lib/communities/client";
import { useToast } from "@/lib/gooey-toast";
import { cn, formatNumber } from "@/lib/utils";

// Discovery page. A tall centred hero statement fills the fold, then the
// directory follows: the generalized category filter row, a full-width search
// field, the counted result total, and the community grid.
export default function ClientComm() {
  const { user } = useSession();
  const isLoggedIn = Boolean(user);
  const { goToLogin } = useRequireAuth();
  const [search, setSearch] = useState("");
  const [source, setSource] = useState<CommunitySource>("All");
  const showNative = source !== "Lemmy";
  const showLemmy = source !== "ASM";
  const [category, setCategory] = useState("all");
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  // The page's own scroll container, so the mobile top bar can fold away on
  // scroll down and return on scroll up like the home and explore feeds.
  const pageScrollRef = useRef<HTMLDivElement>(null);
  const searchSentinelRef = useRef<HTMLDivElement>(null);
  const stripRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  // Boundary markers for the ambient wash, in priority order: the wash runs
  // from the page top through the FIRST rail that renders (joined, else
  // trending, else growing fast), then hands off to the plain surface. Refereed
  // rather than hardcoded so the edge is measured, never a guess.
  const joinedRailRef = useRef<HTMLDivElement>(null);
  const trendingRailRef = useRef<HTMLDivElement>(null);
  const growingRailRef = useRef<HTMLDivElement>(null);
  const searchBandRef = useRef<HTMLDivElement>(null);
  // Live-measured heights. The category strip's real height varies with the
  // device's font metrics (two phones do not round the same), so the search
  // band's sticky offset is never a constant. The wash height is where the
  // first rail ends.
  const [stripH, setStripH] = useState(0);
  const [washH, setWashH] = useState(0);
  // True once the search field has pinned under the category strip. At rest the
  // field sits on the brand wash and must stay transparent so the art reads as
  // one continuous image; once stuck it needs an opaque band so scrolling
  // rails pass cleanly beneath it.
  const [isSearchStuck, setIsSearchStuck] = useState(false);
  const hideTopBar = useHideOnScroll(pageScrollRef);

  // The input updates on every keystroke, but the query only fires on the
  // settled value. Without this each character typed would run the ILIKE scan
  // behind the backend search (and one round trip per keypress); 300ms is the
  // same debounce the app's other search surfaces use.
  const debouncedSearch = useDebounce(search.trim(), 300);
  const isSearchPending = search.trim() !== debouncedSearch;
  const query = useInfiniteCommunitiesQuery({
    category,
    q: debouncedSearch,
    enabled: showNative,
  });
  const lemmy = useLemmyDirectory(showLemmy);
  const directory = showLemmy ? lemmy.communities : [];
  const federated = filterLemmyDirectory(directory, category, debouncedSearch);
  // During cache restoration queries are pending before fetching starts.
  const loadingNative = showNative && query.isPending;
  const loadingLemmy = showLemmy && lemmy.isPending;

  // Watch the zero-height sentinel just above the sticky search. The field
  // pins exactly when the scroller has travelled past the sentinel's in-flow
  // position minus the category strip's height - all layout values
  // (`offsetTop`, `offsetHeight`, `scrollTop`), so there is no viewport-rect
  // math, no breakpoint mirror, and no fractional-DPR rounding to drift. The
  // strip height is measured live and published to state so the band's sticky
  // offset tracks it exactly; a constant leaves a hairline gap on any device
  // whose chip row rounds to a different height.
  //
  // `loadingNative` is the dependency that matters: on the cold load the
  // component renders the skeleton first, so the first run finds both refs null
  // and bails. Without a re-run the empty-dep array would be stale for the life
  // of the page and the sticky search would stay permanently transparent.
  useEffect(() => {
    const sentinel = searchSentinelRef.current;
    const scroller = pageScrollRef.current;
    const strip = stripRef.current;
    if (!sentinel || !scroller || !strip) {
      return;
    }
    const update = () => {
      const h = strip.offsetHeight;
      setStripH(h);
      setIsSearchStuck(scroller.scrollTop >= sentinel.offsetTop - h - 1);
    };
    update();
    scroller.addEventListener("scroll", update, { passive: true });
    const observer = new ResizeObserver(update);
    observer.observe(strip);
    return () => {
      scroller.removeEventListener("scroll", update);
      observer.disconnect();
    };
    // eslint-disable-next-line react/exhaustive-effect-dependencies -- re-run when the scroller mounts after the loading skeleton
  }, [loadingNative]);

  // Bound the ambient wash to the first rail section. One continuous image
  // layer (never two faded copies with a dead seam), ending where the first
  // rendered rail ends - joined if the viewer has any, then trending, then
  // growing fast. A `ResizeObserver` on the content wrapper re-measures
  // whenever pagination, filtering, or the rails themselves change the layout.
  useEffect(() => {
    const content = contentRef.current;
    if (!content) {
      return;
    }
    const update = () => {
      const end =
        joinedRailRef.current ??
        trendingRailRef.current ??
        growingRailRef.current ??
        searchBandRef.current;
      if (end) {
        // Full strength through the whole first rail, then dissolve across the
        // standard 28px inter-section gap so the art is gone by the time the
        // next section's heading begins - it never sits in the fade over a card
        // or over the following heading.
        setWashH(end.offsetTop + end.offsetHeight + 28);
      }
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(content);
    return () => observer.disconnect();
    // eslint-disable-next-line react/exhaustive-effect-dependencies -- re-run when the scroller mounts after the loading skeleton
  }, [loadingNative]);
  const pages = query.data?.pages ?? [];
  const communities = showNative
    ? pages.flatMap((page) => page.communities)
    : [];
  // Native pages carry their own Aura maps. Federated records never enter them.
  const auras = Object.fromEntries(
    pages.flatMap((page) => Object.entries(page.auras ?? {}))
  );
  const moreNative =
    showNative && query.hasNextPage && !query.isFetchNextPageError;
  const counts = pages[0]?.counts ?? {};
  const joined = pages[0]?.joined ?? [];
  // Per-key defaults: a cached or older API payload may omit a section key, and
  // defaulting only the whole object would leave e.g. `top` undefined and throw
  // on `.length` downstream.
  const sections = {
    growing: pages[0]?.sections?.growing ?? [],
    trending: pages[0]?.sections?.trending ?? [],
  };
  const waitingForDirectory = loadingLemmy && communities.length === 0;
  const total = (showNative ? (pages[0]?.total ?? 0) : 0) + federated.length;
  const stats = pages[0]?.stats ?? { communities: 0, members: 0, posts: 0 };
  // Per-key defaults for the same reason as sections: a cached/older payload
  // can omit the whole `sidebar` object or one of its lists.
  const sidebar = {
    activeCategory: pages[0]?.sidebar?.activeCategory ?? null,
    popular: pages[0]?.sidebar?.popular ?? [],
    recentVisits: pages[0]?.sidebar?.recentVisits ?? [],
    topByAura: pages[0]?.sidebar?.topByAura ?? [],
  };

  // The right rail disables its create button when the account is ineligible;
  // this is the safety net for the other entry points (the empty-shelf button)
  // so the wizard never opens only to fail on submit.
  const creationQuota = useCommunityCreationQuotaQuery(isLoggedIn);
  const { toast } = useToast();

  const handleCreate = useCallback(() => {
    if (!isLoggedIn) {
      goToLogin();
      return;
    }
    const quota = creationQuota.data;
    if (quota && !quota.canCreate) {
      toast({
        description: quota.maxed
          ? `You've founded the maximum of ${COMMUNITY_MAX_OWNED} communities`
          : `Founding a community needs ${formatNumber(quota.nextRequirement ?? 0)} standing`,
        variant: "destructive",
      });
      return;
    }
    setIsCreateOpen(true);
  }, [creationQuota.data, goToLogin, isLoggedIn, toast]);

  const handleLoadMore = useCallback(() => {
    if (query.hasNextPage && !query.isFetchingNextPage) {
      void query.fetchNextPage();
    }
  }, [query]);

  const isSearching = debouncedSearch.length > 0;
  const activeLabel =
    COMMUNITY_DISCOVERY_CATEGORIES.find((c) => c.key === category)?.label ??
    "All";
  // Curated rails restate nothing useful once a query or a filter is applied,
  // so they only render on the plain unfiltered view. Each rail is also gated
  // on having content: an empty section is hidden entirely rather than left as
  // a heading over blank space.
  const showRails = showNative && !isSearching && category === "all";
  const showJoinedRail = showRails && joined.length > 0;
  const showTrendingRail = showRails && sections.trending.length > 0;
  const showGrowingRail = showRails && sections.growing.length > 0;
  // The backdrop wrapper only earns its padding around the top rails when at
  // least one of them is actually rendered.
  const showTopRails = showJoinedRail || showTrendingRail;

  let browseHeading = "All communities";
  if (isSearching) {
    browseHeading = `Results for “${debouncedSearch}”`;
  } else if (category !== "all") {
    browseHeading = activeLabel;
  }

  // First paint: render the full page skeleton rather than a half-built page
  // (category chips reading "—", zeroed stats, an empty rails area). It mirrors
  // the real layout exactly, so the swap to live data does not shift anything.
  // keepPreviousData on the query means this only fires on the very first load,
  // never when switching category or search.
  if (loadingNative) {
    return (
      <>
        <CommunitiesPageSkeleton isLoggedIn={isLoggedIn} />
        <MobileBottomNav hidden={false} />
        <CreateCommunityDialog
          onOpenChange={setIsCreateOpen}
          open={isCreateOpen}
        />
      </>
    );
  }

  // Category filter: the generalized shelves lead the page and stay
  // pinned to the top of the scroll area. Horizontally scrollable (the
  // chips are `shrink-0`, so without overflow-x they push the page
  // wider than the viewport); `overscroll-x-contain` keeps a swipe from
  // chaining out to the page. Same treatment as the app's other chip/rail strips.
  return (
    <>
      {/* `communities-cq` makes this column the query container for the card
          width variable, so grid cards and rail cards read back the same size. */}
      <div className="communities-cq border-border/60 flex min-w-0 flex-1 flex-col bg-[hsl(var(--background-alt))] [--community-gutter:1rem] sm:border-x sm:[--community-gutter:1.5rem]">
        <CollapsibleTopBar hidden={hideTopBar}>
          <MobileTopBar />
        </CollapsibleTopBar>
        <div
          className={cn(
            // `overscroll-y-contain` is load-bearing on touch devices: without
            // it a fling into the top/bottom edge chains out of this nested
            // scroller into the document (rubber-band + URL-bar resize). The
            // whole scroller then translates under its own sticky bands, so the
            // category strip slides up out of view and the search band gets
            // sliced in half while both hide-on-scroll signals oscillate.
            // Containing the overscroll keeps the bounce inside this container
            // (which has nothing further to give), so the stickies stay put.
            // `relative` scopes the ambient wash below to this scroll area.
            "hide-native-scrollbar relative min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-y-contain",
            isLoggedIn
              ? "pb-[calc(6rem+env(safe-area-inset-bottom))] lg:pb-8"
              : "pb-24 lg:pb-12"
          )}
          ref={pageScrollRef}
        >
          {/* Single ambient brand wash for the top of the page: hero, search,
              and the first rail, then it hands off to the plain surface below.
              One continuous layer (never two faded copies with a dead seam),
              with its height measured from the first rail's real end. Mask
              fades are px-anchored so short and tall content both keep a clean
              entry under the category strip and a clean exit. */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 overflow-hidden"
            style={washH > 0 ? { height: washH } : undefined}
          >
            <Image
              alt=""
              className="object-cover opacity-20 dark:opacity-15"
              fill
              priority
              sizes="100vw"
              src={bannerAsm}
              style={{
                WebkitMaskImage:
                  "linear-gradient(to bottom, transparent 0, #000 96px, #000 calc(100% - 28px), transparent 100%)",
                maskImage:
                  "linear-gradient(to bottom, transparent 0, #000 96px, #000 calc(100% - 28px), transparent 100%)",
              }}
            />
          </div>
          {/* Content rides above the wash. Plain `relative` (no z-index, no
              stacking context) so the sticky bands below still stick against
              the scroller over their full range. */}
          <div className="relative" ref={contentRef}>
            <div
              className="sticky top-0 z-20 bg-[hsl(var(--background-alt))]/95 backdrop-blur-md"
              ref={stripRef}
            >
              <div className="hide-native-scrollbar flex gap-1.5 overflow-x-auto overscroll-x-contain px-4 py-1.5 sm:px-6 sm:py-2.5">
                {COMMUNITY_DISCOVERY_CATEGORIES.map((entry) => {
                  const isActive = entry.key === category;
                  const nativeCount = showNative ? (counts[entry.key] ?? 0) : 0;
                  const count =
                    nativeCount +
                    filterLemmyDirectory(directory, entry.key, "").length;
                  return (
                    <button
                      aria-pressed={isActive}
                      className={cn(
                        // Rounded-square chips, not pills, so the filter row reads
                        // as a control strip rather than a row of badges.
                        "flex shrink-0 items-center gap-1.5 rounded-lg border px-3.5 py-1.5 text-sm whitespace-nowrap transition-all duration-200 ease-out",
                        isActive
                          ? "pill-nav-active"
                          : "pill-3d-hover text-muted-foreground hover:text-foreground border-transparent"
                      )}
                      key={entry.key}
                      onClick={() => setCategory(entry.key)}
                      type="button"
                    >
                      {entry.label}
                      <span
                        className={cn(
                          "text-xs tabular-nums",
                          isActive ? "opacity-70" : "text-muted-foreground/70"
                        )}
                      >
                        {(loadingLemmy && count === 0) ||
                        (!showNative && !lemmy.data)
                          ? "—"
                          : formatNumber(count)}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
            {/* Hero statement, sitting directly under the category strip so the
              directory is reachable without scrolling a full screen. It reads
              off the scroller-level wash above - no local art layer, so the
              type always sits on a clean field with no vignette behind it. */}
            <div className="relative">
              <header className="relative px-4 pt-6 pb-4 sm:px-6 sm:pt-8 sm:pb-6">
                <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-4 sm:gap-y-5">
                  {/* The heading has its own full-width row on phones; the
                      stats below share the same edges in three equal columns. */}
                  <div className="min-w-0 flex-auto">
                    <div className="flex items-start justify-between gap-3">
                      <h1 className="text-foreground flex flex-col items-start text-[clamp(1.75rem,8.4vw,2.25rem)] leading-[1.06] font-extrabold tracking-tight sm:text-4xl lg:text-5xl">
                        <span>Discover your</span>
                        <span className="flex items-center gap-[0.16em]">
                          <span>next</span>
                          <Image
                            alt="asocialmedia"
                            className="h-[1.2em] w-auto shrink-0"
                            priority
                            src={zephImage}
                          />
                          <span>community</span>
                        </span>
                      </h1>
                    </div>
                    <div className="mt-3 flex items-center justify-between gap-3">
                      <p className="text-muted-foreground max-w-lg text-sm sm:text-base">
                        {showNative
                          ? "Find a new space to play, chill, and hang out."
                          : "Read public communities from across the Fediverse via Lemmy."}
                      </p>
                      {showNative ? (
                        <CommunityCreationInfo
                          className="xl:hidden"
                          quota={creationQuota.data}
                        />
                      ) : null}
                    </div>
                    {/* The right rail is the create home on wide screens; below
                      xl it is absent, so the hero carries the action. It
                      renders nothing when the gate is unmet. */}
                    {showNative &&
                    (!creationQuota.data || creationQuota.data.canCreate) ? (
                      <div className="mt-5 w-full xl:hidden">
                        <CommunityCreateButton
                          onCreate={handleCreate}
                          quota={creationQuota.data}
                        />
                      </div>
                    ) : null}
                  </div>

                  {/* Totals fill the mobile row; wider layouts keep the
                      compact panel beside the statement when space allows. */}
                  {showNative ? (
                    <dl
                      aria-label="ASM totals"
                      className="sidebar-subcard grid w-full max-w-full shrink-0 grid-cols-3 rounded-2xl px-3 py-3 text-center sm:flex sm:w-auto sm:gap-7 sm:px-5 sm:py-4 sm:text-left"
                    >
                      {[
                        {
                          icon: Users,
                          label: "ASM spaces",
                          value: stats.communities,
                        },
                        {
                          icon: UserRound,
                          label: "ASM members",
                          value: stats.members,
                        },
                        {
                          icon: FileText,
                          label: "ASM posts",
                          value: stats.posts,
                        },
                      ].map((stat) => (
                        <div
                          className="flex min-w-0 flex-col gap-1"
                          key={stat.label}
                        >
                          <dt className="text-muted-foreground flex items-center justify-center gap-1 text-[11px] font-medium sm:justify-start sm:gap-1.5 sm:text-xs">
                            <stat.icon
                              aria-hidden="true"
                              className="text-primary size-3 shrink-0 sm:size-3.5"
                              fill="currentColor"
                            />
                            {stat.label}
                          </dt>
                          <dd className="text-foreground text-[28px] leading-none font-extrabold tabular-nums sm:text-3xl">
                            {formatNumber(stat.value)}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  ) : null}
                </div>
              </header>
            </div>

            {/* Sentinel and search stay direct children of the content wrapper
              (which spans the whole scroll area), never inside a short
              section: `position: sticky` is constrained to its parent's box,
              so housing the field in the hero would shove it straight up under
              the category strip and slice it in half. */}

            {/* Sentinel: a zero-height marker whose in-flow position (minus the
              measured strip height) is exactly where the search field pins,
              flipping the band opaque. */}
            <div aria-hidden="true" ref={searchSentinelRef} />
            <div
              className={cn(
                // The sticky offset is driven by the measured strip height (see
                // `stripH`): the band tucks 1px under the higher-z category
                // strip, sealing the subpixel crack where fractional-DPR
                // rounding would otherwise leak scrolling content through as a
                // visible gap-line. The top 1px is band padding, never content,
                // so nothing is clipped. `top-[45px]` / `sm:top-[53px]` stay as
                // the SSR/no-measure fallback.
                "sticky top-[45px] z-10 px-4 pt-2 pb-2 transition-colors duration-150 sm:top-[53px] sm:px-6 sm:py-2.5",
                isSearchStuck
                  ? "bg-[hsl(var(--background-alt))]/95 backdrop-blur-md"
                  : "bg-transparent"
              )}
              ref={searchBandRef}
              style={stripH > 0 ? { top: stripH - 1 } : undefined}
            >
              <div className="flex flex-wrap items-center gap-2">
                <div className="search-panel-3d flex min-w-0 flex-[1_1_15rem] items-center gap-3 px-4">
                  <Search className="text-muted-foreground size-4 shrink-0" />
                  <input
                    aria-label="Search communities"
                    autoComplete="off"
                    className="text-foreground placeholder:text-muted-foreground h-12 w-full min-w-0 bg-transparent text-sm outline-none"
                    onChange={(event) => setSearch(event.target.value)}
                    placeholder="Search communities"
                    type="text"
                    value={search}
                  />
                  {search ? (
                    <button
                      aria-label="Clear search"
                      className="text-muted-foreground hover:text-foreground shrink-0 rounded-full p-1 transition-colors"
                      onClick={() => setSearch("")}
                      type="button"
                    >
                      <X className="size-4" />
                    </button>
                  ) : null}
                </div>
                <CommunitySegments
                  className="flex-[1_0_13rem] sm:flex-none"
                  label="Community source"
                  options={communitySources}
                  value={source}
                  onChange={setSource}
                />
              </div>
            </div>
            {showLemmy && (lemmy.isError || lemmy.data?.partial) ? (
              <div className="px-4 sm:px-6">
                <CommunityNotice retry={() => lemmy.refetch()}>
                  {lemmy.isError
                    ? "Lemmy is temporarily unavailable."
                    : "Some Lemmy communities are unavailable."}
                </CommunityNotice>
              </div>
            ) : null}
            {/* Each collection supplies its own leading space so adjacent
                collections never accumulate two sets of section padding. */}
            {showTopRails ? (
              // The top rails (Joined, Trending) read off the scroller-level
              // wash - no local art layer, so the hero, the search field and the
              // rails all sit on one continuous image with no seams.
              <div className="flex flex-col gap-6 pt-4 sm:gap-8 sm:pt-5">
                {showJoinedRail ? (
                  <div ref={joinedRailRef}>
                    <CommunityRail
                      communities={joined}
                      icon={Users}
                      auras={auras}
                      title="Joined on ASM"
                    />
                  </div>
                ) : null}
                {showTrendingRail ? (
                  <div ref={trendingRailRef}>
                    <CommunityRail
                      communities={sections.trending}
                      icon={Flame}
                      auras={auras}
                      title="Trending on ASM"
                    />
                  </div>
                ) : null}
              </div>
            ) : null}
            {/* Growing fast sits past the backdrop, on the plain surface. */}
            {showGrowingRail ? (
              <div className="pt-6 sm:pt-8" ref={growingRailRef}>
                <CommunityRail
                  communities={sections.growing}
                  icon={Zap}
                  auras={auras}
                  title="Growing on ASM"
                />
              </div>
            ) : null}
            {/* All communities: the browsable, paginated grid. */}
            <div className="px-4 pt-6 pb-2 sm:px-6 sm:pt-8 sm:pb-10">
              <div className="mb-3 flex items-center gap-2.5">
                <LayoutGrid
                  className="text-primary size-5 shrink-0"
                  fill="currentColor"
                />
                <h2 className="text-foreground text-lg font-bold tracking-tight">
                  {browseHeading}
                </h2>
              </div>

              {/* Result count: the filter's total, not the rendered page size. */}
              <div className="mb-3 flex items-center justify-between gap-3">
                {waitingForDirectory ? (
                  <output className="text-muted-foreground text-sm">
                    Loading communities…
                  </output>
                ) : (
                  <p className="text-muted-foreground text-sm">
                    <span className="text-foreground font-semibold tabular-nums">
                      {formatNumber(total)}
                    </span>{" "}
                    {total === 1 ? "Result" : "Results"} Found
                  </p>
                )}
                {!waitingForDirectory &&
                ((showNative &&
                  query.isFetching &&
                  !query.isFetchingNextPage) ||
                  (showLemmy && lemmy.isFetching) ||
                  isSearchPending) ? (
                  <span className="text-muted-foreground text-xs">
                    Refreshing…
                  </span>
                ) : null}
              </div>

              {waitingForDirectory ? (
                <CommunityLoadMore />
              ) : (
                <CommunityGrid
                  auras={auras}
                  communities={communities}
                  federated={federated}
                  moreNative={moreNative}
                  isSearching={isSearching}
                  label={activeLabel}
                  lemmyOnly={!showNative}
                  unavailable={
                    (showLemmy && lemmy.isError) ||
                    (showNative && query.isError)
                  }
                />
              )}

              {showNative && query.isError ? (
                <CommunityNotice
                  retry={
                    query.isFetchNextPageError
                      ? handleLoadMore
                      : () => query.refetch()
                  }
                >
                  {query.isFetchNextPageError
                    ? "Couldn’t load more ASM communities."
                    : "ASM communities are temporarily unavailable."}
                </CommunityNotice>
              ) : null}
              {moreNative ? (
                <InfiniteScrollContainer
                  className="pt-6"
                  onBottomReached={handleLoadMore}
                >
                  <CommunityLoadMore />
                </InfiniteScrollContainer>
              ) : null}
            </div>
          </div>
        </div>
      </div>

      {showNative ? (
        <CommunitiesRightRail
          auras={auras}
          onCreate={handleCreate}
          onSelectCategory={setCategory}
          sidebar={sidebar}
        />
      ) : null}

      {/* Same hide signal as the collapsible top bar above, so the dock and
          the top chrome move in lockstep instead of flickering against each
          other on separate scroll listeners. */}
      <MobileBottomNav hidden={hideTopBar} />
      <CreateCommunityDialog
        onOpenChange={setIsCreateOpen}
        open={isCreateOpen}
      />
    </>
  );
}

// Pagination placeholder shaped like the grid it extends: two community-card
// boxes at the same rhythm. The shared LoadMoreSkeleton renders tall post
// cards (avatar row + bento media), which read as a huge blank overflow gap
// under the last community while the next page loads on slow mobile links.
function CommunityLoadMore() {
  return (
    <div aria-hidden="true" className="community-grid">
      {[0, 1].map((index) => (
        <div
          className="sidebar-subcard flex animate-pulse flex-col overflow-hidden rounded-2xl"
          key={`community-load-more-${index}`}
        >
          <div className="bg-muted h-28 w-full sm:h-36" />
          <div className="flex flex-1 flex-col px-4 pb-4 sm:px-5 sm:pb-5">
            <div className="bg-muted -mt-8 size-14 rounded-xl sm:-mt-10 sm:size-18" />
            <div className="bg-muted mt-3 h-5 w-2/3 rounded-md" />
            <div className="bg-muted mt-1.5 h-3.5 w-1/3 rounded-md" />
            <div className="bg-muted mt-2 h-4 w-full rounded-md" />
            <div className="bg-muted mt-1.5 h-4 w-4/5 rounded-md" />
          </div>
        </div>
      ))}
    </div>
  );
}

function CommunityGrid({
  auras,
  communities,
  federated,
  isSearching,
  label,
  lemmyOnly,
  moreNative,
  unavailable,
}: {
  auras: Record<string, number>;
  communities: CommunityData[];
  federated: LemmyCommunity[];
  isSearching: boolean;
  label: string;
  lemmyOnly: boolean;
  moreNative: boolean;
  unavailable: boolean;
}) {
  if (communities.length === 0 && federated.length === 0) {
    if (unavailable) {
      return null;
    }
    return (
      // No panel here on purpose: an empty shelf is not a card, and wrapping it
      // in a bordered surface reads as one broken card in the grid. The
      // illustration and the copy sit straight on the page.
      <div className="flex flex-col items-center gap-3 px-6 py-16 text-center">
        <Image
          alt=""
          className="h-24 w-auto object-contain"
          draggable={false}
          height={128}
          src={noSearchImage}
          width={128}
        />
        <p className="text-foreground text-sm font-medium">
          {isSearching
            ? "No communities match that search"
            : `Nothing in ${label} yet`}
        </p>
        <p className="text-muted-foreground max-w-md text-xs leading-relaxed">
          {lemmyOnly || isSearching
            ? "Try another category or look for a different community name."
            : "This shelf is waiting on its first community. Make one for the thing you keep coming back to: a game, a language, a city, a weekly ritual. Name it, set the tone, and the regulars find their way in."}
        </p>
      </div>
    );
  }

  return (
    // `.community-grid` owns the column count in globals.css (container-query
    // driven, so it responds to the content column's real width rather than the
    // viewport) and the rail cards read the same `community-card-w` width, so
    // grid cards and rail cards are identical at every size.
    <div className="community-grid">
      {communityRows(communities, federated, moreNative).map((row) =>
        row.source === "Lemmy" ? (
          <LemmyCommunityCard
            community={row.community}
            key={row.community.id}
          />
        ) : (
          <CommunityCard
            aura={auras[row.community.id] ?? 0}
            community={row.community}
            key={row.community.id}
          />
        )
      )}
    </div>
  );
}
