"use client";

import { lemmyLink, lemmyPath, lemmyTarget } from "@asm/protocols/contracts";
import type { LemmyCommunity, LemmySort } from "@asm/protocols/contracts";
import { ArrowLeft } from "lucide-react";
import { motion } from "motion/react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useRef, useState } from "react";
import type { ReactNode, RefObject } from "react";

import { CommunityHero } from "@/components/communities/page/community-hero";
import { CommunityPostsShell } from "@/components/communities/page/community-posts-shell";
import { FeedErrorState } from "@/components/feeds/feed-error-state";
import { AnimatedTabButton } from "@/components/home/feedview/animated-tab-trigger";
import FeedEnd from "@/components/home/feedview/feed-end";
import { FeedScrollbar } from "@/components/layouts/feed/feed-scrollbar";
import MobileBottomNav from "@/components/layouts/navigation/mobile/mobile-bottom-nav";
import MobileTopBar from "@/components/layouts/navigation/mobile/mobile-top-bar";
import FeedViewSkeleton from "@/components/layouts/skeletons/feed-view-skeleton";
import { ExternalVisitButton } from "@/components/protocols/external-visit-button";
import { useHideOnScroll } from "@/hooks/use-hide-on-scroll";
import { useSession } from "@/lib/auth/session-context";
import { cn, formatNumber } from "@/lib/utils";

import { LemmySidebar, LemmySidebarButton } from "./about";
import { LemmyBadge, LemmyIcon } from "./badge";
import { CommunityNotice, lemmyImage } from "./community";
import { LemmyPostCard, LemmyThread, MatureNotice } from "./content";
import { LemmyPagination } from "./pagination";
import { LemmyReadError, useLemmyDiscussion, useLemmyFeed } from "./queries";
import { LemmyReaderSkeleton } from "./skeleton";

function VisitCommunity({ community }: { community: LemmyCommunity }) {
  const href = lemmyLink(community.id);
  if (!href) {
    return <LemmyBadge mature={community.nsfw} />;
  }
  return (
    <ExternalVisitButton
      href={href}
      provider="Lemmy"
      icon={<LemmyIcon className="size-5" />}
    />
  );
}

function isWithdrawn(error: Error | null) {
  return error instanceof LemmyReadError && [400, 404].includes(error.status);
}

function BackLink({ community }: { community?: LemmyCommunity }) {
  return (
    <Link
      aria-label={
        community ? `Back to ${community.handle}` : "Back to communities"
      }
      className="icon-btn-3d relative flex size-8 shrink-0 items-center justify-center self-center rounded-full after:absolute after:-inset-1.5 after:rounded-full"
      href={community ? lemmyPath("community", community.ref) : "/communities"}
    >
      <ArrowLeft aria-hidden className="size-3.5" />
    </Link>
  );
}

function NoContent({
  error,
  retry,
}: {
  error: Error | null;
  retry?: () => void;
}) {
  const missing = !error || isWithdrawn(error);
  return (
    <div className="border-border/60 mx-auto flex min-h-0 min-w-0 flex-1 flex-col bg-[hsl(var(--background-alt))] sm:border-x lg:max-w-5xl">
      <MobileTopBar />
      <div className="border-border/60 flex shrink-0 items-center gap-3 border-b px-3 py-2">
        <BackLink />
        <h1 className="text-lg font-bold">Communities</h1>
      </div>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto pb-24 lg:pb-12">
        <FeedErrorState
          title={missing ? "Content unavailable" : "Couldn’t reach Lemmy"}
          message={
            missing
              ? "This content is unavailable or hidden by your settings."
              : "Lemmy is temporarily unavailable. Try again in a moment."
          }
          onRetry={missing ? undefined : retry}
          retryLabel="Retry"
        />
      </div>
    </div>
  );
}

function Layout({
  children,
  community,
}: {
  children: ReactNode;
  community: LemmyCommunity;
}) {
  return (
    <>
      <div className="border-border/60 mx-auto flex min-h-0 min-w-0 flex-1 flex-col bg-[hsl(var(--background-alt))] sm:border-x lg:max-w-5xl">
        <MobileTopBar />
        {children}
      </div>
      <LemmySidebar community={community} />
    </>
  );
}

function Discussion({ post }: { post: string }) {
  const { user } = useSession();
  const scrollRef = useRef<HTMLDivElement>(null);
  const query = useLemmyDiscussion(post);
  if (query.isPending) {
    return <LemmyReaderSkeleton discussion />;
  }
  const { discussion } = query;
  const retry = () => query.refetch();
  if (query.isError || !discussion) {
    return <NoContent error={query.error} retry={retry} />;
  }
  const { community } = discussion;
  return (
    <MatureNotice
      key={query.scope}
      mature={community.nsfw || discussion.post.nsfw}
      backHref={
        community.nsfw ? "/communities" : lemmyPath("community", community.ref)
      }
    >
      <Layout community={community}>
        <div className="border-border/60 flex shrink-0 items-center gap-3 border-b px-3 py-2">
          <BackLink community={community} />
          <Link
            className="min-w-0 flex-1"
            href={lemmyPath("community", community.ref)}
          >
            <span className="text-foreground block truncate font-bold">
              {community.title}
            </span>
            <span className="text-muted-foreground block truncate text-xs">
              {community.handle}
            </span>
          </Link>
          <VisitCommunity community={community} />
          <LemmySidebarButton community={community} />
        </div>
        <div className="relative flex min-h-0 flex-1 flex-col">
          <div
            className={cn(
              "hide-native-scrollbar min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-y-contain",
              user ? "pb-28 lg:pb-6" : "pb-48 lg:pb-20"
            )}
            ref={scrollRef}
          >
            <LemmyThread discussion={discussion} retry={retry} />
          </div>
          <FeedScrollbar containerRef={scrollRef} />
        </div>
      </Layout>
    </MatureNotice>
  );
}

const sorts = ["active", "hot", "new", "top"] as const;

function FeedTabs({
  community,
  sort,
  onChange,
  scrollRef,
}: {
  community: LemmyCommunity;
  sort: LemmySort;
  onChange: (sort: LemmySort) => void;
  scrollRef: RefObject<HTMLDivElement | null>;
}) {
  const hidden = useHideOnScroll(scrollRef, 2);
  const [focused, setFocused] = useState(false);
  return (
    <div className="pointer-events-none sticky top-12 z-10 shrink-0 overflow-hidden">
      <div
        className={cn(
          "bg-background border-border/60 flex items-center border-b transition-transform duration-200 ease-out motion-reduce:transition-none",
          hidden && !focused
            ? "-translate-y-full"
            : "pointer-events-auto translate-y-0"
        )}
        onFocusCapture={() => setFocused(true)}
        onBlurCapture={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) {
            setFocused(false);
          }
        }}
      >
        <fieldset className="flex min-w-0 flex-1 items-center">
          <legend className="sr-only">Sort posts, {sort} selected</legend>
          {sorts.map((value) => (
            <AnimatedTabButton
              key={value}
              active={value === sort}
              layoutId="lemmy-community-sort"
              className="capitalize data-[state=active]:px-5 sm:data-[state=active]:px-8"
              onClick={() => {
                scrollRef.current?.scrollTo({ top: 0, behavior: "instant" });
                onChange(value);
              }}
            >
              {value}
            </AnimatedTabButton>
          ))}
        </fieldset>
        <div className="mr-2 ml-1 lg:hidden">
          <LemmySidebarButton community={community} />
        </div>
      </div>
    </div>
  );
}

function CommunityFeed({ reference }: { reference: string }) {
  const { user } = useSession();
  // Keep the measured header in place while a sort or page loads, scoped
  // to the current viewer and moderation settings. Always discard old posts.
  const [selection, setSelection] = useState<{
    sort: LemmySort;
    scope?: string;
    header?: LemmyCommunity;
  }>({ sort: "active" });
  const query = useLemmyFeed(reference, selection.sort);
  const pageError =
    query.isError && query.page > 1 && !isWithdrawn(query.error);
  const keepHeader =
    selection.scope === query.scope && (query.isPending || pageError);
  if (selection.header && !keepHeader) {
    setSelection({ sort: selection.sort });
  }
  const community = keepHeader ? selection.header : query.community;
  if (query.isPending && !community) {
    return <LemmyReaderSkeleton />;
  }
  if (!community || isWithdrawn(query.error)) {
    return <NoContent error={query.error} retry={() => query.refetch()} />;
  }

  return (
    <MatureNotice
      key={query.scope}
      mature={community.nsfw}
      backHref="/communities"
    >
      <Layout community={community}>
        <CommunityPostsShell
          accentColor="ember"
          name={community.title}
          handle={community.handle}
          backLink={<BackLink />}
          renderHeader={({ detailsStyle, ...identity }) => (
            <CommunityHero
              {...identity}
              accentColor="ember"
              handle={community.handle}
              avatarSeed={community.id}
              name={community.title}
              avatarUrl={lemmyImage(community.icon)}
              bannerUrl={lemmyImage(community.banner)}
              details={
                <motion.span style={detailsStyle} className="shrink-0">
                  · {formatNumber(community.subscribers)} subscribers
                  {community.nsfw ? " · 18+" : ""}
                </motion.span>
              }
              actions={
                <motion.div
                  className="pointer-events-auto relative z-30 col-span-full ml-auto flex items-center gap-2 justify-self-end"
                  style={detailsStyle}
                >
                  <VisitCommunity community={community} />
                </motion.div>
              }
            />
          )}
        >
          {(scrollRef) => (
            <div className="flex min-h-[calc(100%_-_3rem)] flex-col">
              <FeedTabs
                community={community}
                sort={selection.sort}
                scrollRef={scrollRef}
                onChange={(sort) =>
                  setSelection({ sort, header: community, scope: query.scope })
                }
              />
              <div className="relative isolate z-0">
                <output className="sr-only">
                  {query.isPending ? "Loading posts" : `Page ${query.page}`}
                </output>
                {query.isPending ? (
                  <FeedViewSkeleton count={3} source="asm" />
                ) : null}
                {pageError ? (
                  <FeedErrorState
                    message={`Couldn’t load page ${query.page}.`}
                    onRetry={() => query.refetch()}
                    isRetrying={query.isFetching}
                    retryLabel="Retry"
                  />
                ) : null}
                {query.isSuccess && query.posts.length === 0 ? (
                  <div className="px-4">
                    <CommunityNotice>
                      No public posts in this selection.
                    </CommunityNotice>
                  </div>
                ) : null}
                {query.posts.map((post) => (
                  <MatureNotice
                    key={post.id}
                    mature={post.nsfw && !community.nsfw}
                  >
                    <LemmyPostCard
                      communityHandle={community.handle}
                      post={post}
                      matureCommunity={community.nsfw}
                    />
                  </MatureNotice>
                ))}
                <div
                  className={cn(
                    "flex justify-center px-4 pt-4",
                    user ? "pb-4" : "pb-28 lg:pb-20"
                  )}
                >
                  {!query.isPending && query.lastKnown > 1 && (
                    <LemmyPagination
                      page={query.page}
                      lastKnown={query.lastKnown}
                      onChange={(page) => {
                        if (page === query.page) {
                          return;
                        }
                        scrollRef.current?.scrollTo({
                          top: 0,
                          behavior: "instant",
                        });
                        setSelection({
                          sort: selection.sort,
                          header: community,
                          scope: query.scope,
                        });
                        query.goToPage(page);
                      }}
                    />
                  )}
                  {query.lastKnown === 1 && query.posts.length > 0 && (
                    <FeedEnd />
                  )}
                </div>
              </div>
            </div>
          )}
        </CommunityPostsShell>
      </Layout>
    </MatureNotice>
  );
}

export default function LemmyReader() {
  const params = useSearchParams();
  const target = lemmyTarget(params);
  return (
    <div
      className="relative isolate flex min-h-0 min-w-0 flex-1 overflow-hidden"
      key={params.toString()}
    >
      {target?.kind === "post" ? <Discussion post={target.ref} /> : null}
      {target?.kind === "community" ? (
        <CommunityFeed reference={target.ref} />
      ) : null}
      {target ? null : <NoContent error={null} />}
      <MobileBottomNav />
    </div>
  );
}
