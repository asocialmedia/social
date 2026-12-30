"use client";

import { personKey } from "@asm/protocols/discovery";
import type {
  ExplorePeopleSourceFilter,
  ExplorePersonSource,
} from "@asm/protocols/discovery";
import { Button } from "@asm/ui/shadui/button";
import { Dialog } from "@asm/ui/shadui/dialog";
import noSearchImage from "@assets/general/nosearch.png";
import { Clock, RotateCcw, SlidersHorizontal, UserCheck } from "lucide-react";
import Image from "next/image";
import { useState } from "react";

import { FeedErrorState } from "@/components/feeds/feed-error-state";
import InfiniteScrollContainer from "@/components/layouts/feed/infinite-scroll-container";
import { cn } from "@/lib/utils";

import { ExplorePeopleCard } from "./explore-people-card";
import { ExplorePeopleDialog } from "./explore-people-dialog";
import { ExplorePeopleMasonry } from "./explore-people-masonry";
import { PeopleSearchField, PeopleSourceMark } from "./explore-people-rail";
import { ExplorePeopleDirectorySkeleton } from "./explore-people-skeleton";
import type { ExplorePeopleController } from "./use-explore-people";

const SOURCE_OPTIONS: { label: string; value: ExplorePeopleSourceFilter }[] = [
  { label: "All", value: "all" },
  { label: "asocialmedia", value: "asm" },
  { label: "Bluesky", value: "bluesky" },
  { label: "Mastodon", value: "mastodon" },
];

function sourceUnavailableLabel(sources: readonly ExplorePersonSource[]) {
  const names = {
    asm: "asocialmedia",
    bluesky: "Bluesky",
    mastodon: "Mastodon",
  };
  const affected = sources.map((source) => names[source]).join(" and ");
  if (sources.length === 3) {
    return "People directory is temporarily unavailable.";
  }
  return `${
    affected + (sources.length === 1 ? " is" : " are")
  } temporarily unavailable. Showing available results.`;
}

export function ExplorePeopleBoard({
  controller,
}: {
  controller: ExplorePeopleController;
}) {
  const {
    clearFilters,
    followingOnly,
    hasActiveFilters,
    hasNextPage,
    isError,
    isFetching,
    isFetchingNextPage,
    isPending,
    loadMore,
    newOnly,
    people,
    previewPerson,
    query,
    queryError,
    queryKeySignature,
    refetchAll,
    retry,
    setFollowState,
    setNewOnly,
    setPreviewPerson,
    setQuery,
    setSourceFilter,
    sourceFilter,
    toggleFollowingFilter,
    unavailableSources,
  } = controller;

  const [filtersOpen, setFiltersOpen] = useState(false);
  const filterCount = Number(newOnly) + Number(followingOnly);
  const isRateLimited =
    queryError instanceof Error && queryError.message === "rate_limited";

  let body: React.ReactNode;
  if (isPending && people.length === 0) {
    body = <ExplorePeopleDirectorySkeleton />;
  } else if (isError && people.length === 0) {
    body = (
      <FeedErrorState
        isRetrying={isFetching}
        message={
          isRateLimited
            ? "Too many requests right now. Please wait a moment and try again."
            : "We couldn't load people right now. Please try again."
        }
        onRetry={retry}
      />
    );
  } else if (
    people.length === 0 &&
    !hasNextPage &&
    unavailableSources.length > 0
  ) {
    body = null;
  } else if (people.length === 0 && !hasNextPage) {
    body = (
      <div className="flex flex-col items-center justify-center gap-3 px-4 py-14 text-center">
        <Image
          alt=""
          className="h-36 w-auto object-contain"
          draggable={false}
          height={1024}
          src={noSearchImage}
          width={1536}
        />
        <p className="font-medium">No people match those filters</p>
        <p className="text-muted-foreground max-w-xs text-sm">
          Try a different name or handle, or clear the filters to see everyone
          again.
        </p>
        {hasActiveFilters ? (
          <Button
            className="mt-1"
            onClick={clearFilters}
            type="button"
            variant="premium-neutral"
          >
            Clear filters
          </Button>
        ) : null}
      </div>
    );
  } else {
    body = (
      <InfiniteScrollContainer
        onBottomReached={loadMore}
        prefetchDistance={1800}
      >
        <ExplorePeopleMasonry scope={queryKeySignature}>
          {people.map((person) => (
            <ExplorePeopleCard
              followers={person.followers}
              isFollowing={person.following}
              key={personKey(person)}
              onFollowStateChange={(next) => setFollowState(person, next)}
              onPreview={setPreviewPerson}
              person={person}
            />
          ))}
        </ExplorePeopleMasonry>
        {isFetchingNextPage ? (
          <div className="mt-4">
            <ExplorePeopleDirectorySkeleton compact />
          </div>
        ) : null}
        {isError ? (
          <FeedErrorState
            compact
            isRetrying={isFetching}
            message="Couldn't load more people right now."
            onRetry={retry}
          />
        ) : null}
        {hasNextPage && !isError && !isFetching ? (
          <div className="flex justify-center p-4">
            <Button onClick={loadMore} type="button" variant="premium">
              Load more people
            </Button>
          </div>
        ) : null}
      </InfiniteScrollContainer>
    );
  }

  return (
    <>
      <div className="@container space-y-4 px-4 pt-4 pb-8">
        <div className="flex items-center gap-2.5 xl:hidden">
          <div className="min-w-0 flex-1">
            <PeopleSearchField onQueryChange={setQuery} query={query} />
          </div>
          <button
            type="button"
            aria-expanded={filtersOpen}
            aria-label={`People filters${filterCount ? `, ${filterCount} active` : ""}`}
            onClick={() => setFiltersOpen((open) => !open)}
            className="icon-btn-3d relative grid size-10 shrink-0 place-items-center @min-[690px]:hidden"
          >
            <SlidersHorizontal
              aria-hidden
              className={cn(
                "size-4",
                (filtersOpen || filterCount > 0) && "text-primary"
              )}
            />
            {filterCount ? (
              <span className="btn-3d absolute -top-1 -right-1 grid size-4 place-items-center rounded-full! text-[10px] font-semibold">
                {filterCount}
              </span>
            ) : null}
          </button>
        </div>

        <div
          aria-label="Directory controls"
          className="flex flex-col gap-2.5 @min-[690px]:flex-row @min-[690px]:items-center @min-[690px]:justify-between"
          role="toolbar"
        >
          <output aria-live="polite" className="sr-only">
            {people.length} {people.length === 1 ? "person" : "people"} shown
          </output>

          <fieldset className="segmented-3d m-0 flex w-full min-w-0 items-center gap-0.5 rounded-full! border-0 p-1 @min-[690px]:inline-flex @min-[690px]:w-auto">
            <legend className="sr-only">Filter by network</legend>
            {SOURCE_OPTIONS.map((option) => {
              const active = sourceFilter === option.value;
              return (
                <button
                  aria-label={option.label}
                  aria-pressed={active}
                  className={cn(
                    "focus-visible:ring-ring inline-flex h-8 flex-auto cursor-pointer items-center justify-center gap-1 rounded-full px-1 text-[11px] leading-none font-semibold whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:outline-none @min-[400px]:px-2.5 @min-[400px]:text-xs @min-[690px]:flex-none @min-[690px]:px-3",
                    !active && "pill-3d-hover text-muted-foreground",
                    active && option.value === "all" && "segment-3d",
                    active && option.value === "asm" && "segment-3d-orange",
                    active &&
                      option.value === "bluesky" &&
                      "segment-3d-bluesky",
                    active &&
                      option.value === "mastodon" &&
                      "mastodon-3d-surface text-white"
                  )}
                  key={option.value}
                  onClick={() => setSourceFilter(option.value)}
                  type="button"
                >
                  <PeopleSourceMark active={active} source={option.value} />
                  <span className={cn(!active && "@max-[320px]:sr-only")}>
                    {option.value === "asm" ? (
                      <>
                        <span className="@min-[440px]:hidden">ASM</span>
                        <span className="hidden @min-[440px]:inline">
                          {option.label}
                        </span>
                      </>
                    ) : (
                      option.label
                    )}
                  </span>
                </button>
              );
            })}
          </fieldset>

          <div
            className={cn(
              "flex-wrap items-center gap-1.5 xl:flex @min-[690px]:flex @min-[690px]:shrink-0 @min-[690px]:justify-end",
              filtersOpen ? "flex" : "hidden"
            )}
          >
            <button
              aria-pressed={newOnly}
              className={cn(
                "focus-visible:ring-ring inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full px-3 text-xs font-medium whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:outline-none",
                newOnly
                  ? "orange-3d-surface bg-linear-to-b from-[#ff9500] to-[#e65500] font-semibold text-white"
                  : "chip-3d text-muted-foreground hover:text-foreground"
              )}
              onClick={() => setNewOnly((value) => !value)}
              type="button"
            >
              <Clock aria-hidden className="size-3.5 shrink-0" />
              New joins
            </button>
            <button
              aria-pressed={followingOnly}
              className={cn(
                "focus-visible:ring-ring inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full px-3 text-xs font-medium whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:outline-none",
                followingOnly
                  ? "orange-3d-surface bg-linear-to-b from-[#ff9500] to-[#e65500] font-semibold text-white"
                  : "chip-3d text-muted-foreground hover:text-foreground"
              )}
              onClick={toggleFollowingFilter}
              type="button"
            >
              <UserCheck aria-hidden className="size-3.5 shrink-0" />
              Following
            </button>
            {hasActiveFilters ? (
              <button
                className="text-muted-foreground hover:text-foreground focus-visible:outline-ring inline-flex h-8 shrink-0 cursor-pointer items-center gap-1 rounded-full px-2 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2"
                onClick={clearFilters}
                type="button"
              >
                <RotateCcw aria-hidden className="size-3" />
                Reset
              </button>
            ) : null}
          </div>
        </div>

        {unavailableSources.length > 0 ? (
          <div className="surface-3d flex flex-wrap items-center justify-between gap-2 rounded-2xl! px-3.5 py-2.5">
            <p className="text-muted-foreground text-xs">
              {sourceUnavailableLabel(unavailableSources)}
            </p>
            <Button
              className="h-7 rounded-full! px-3 text-xs!"
              disabled={isFetching}
              onClick={refetchAll}
              size="sm"
              type="button"
              variant="premium-neutral"
            >
              Retry
            </Button>
          </div>
        ) : null}

        {body}
      </div>

      <Dialog
        onOpenChange={(open) => {
          if (!open) {
            setPreviewPerson(null);
          }
        }}
        open={previewPerson !== null}
      >
        {previewPerson ? (
          <ExplorePeopleDialog
            followers={previewPerson.followers}
            isFollowing={previewPerson.following}
            onFollowStateChange={(next) => setFollowState(previewPerson, next)}
            person={previewPerson}
          />
        ) : null}
      </Dialog>
    </>
  );
}
