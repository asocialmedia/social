"use client";

import {
  DEFAULT_EXPLORE_PEOPLE_LIMIT,
  explorePeopleResponseSchema,
  personKey,
  updatePeopleFollow,
} from "@asm/protocols/discovery";
import type {
  ExplorePeopleResponse,
  ExplorePeopleSourceFilter,
  ExplorePerson,
  ExplorePersonSource,
} from "@asm/protocols/discovery";
import { Button } from "@asm/ui/shadui/button";
import { Dialog } from "@asm/ui/shadui/dialog";
import noSearchImage from "@assets/general/nosearch.png";
import type { InfiniteData } from "@tanstack/react-query";
import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { Clock, RotateCcw, UserCheck } from "lucide-react";
import Image from "next/image";
import { useCallback, useEffect, useMemo, useState } from "react";

import { useSession } from "@/app/(main)/session-provider";
import { FeedErrorState } from "@/components/feeds/feed-error-state";
import InfiniteScrollContainer from "@/components/layouts/feed/infinite-scroll-container";
import { useRequireAuth } from "@/hooks/auth/use-require-auth";
import { useFeedRecovery } from "@/hooks/feed/use-feed-recovery";
import { useNetworkSettings } from "@/hooks/feed/use-network-settings";
import useDebounce from "@/hooks/use-debounce";
import { cn } from "@/lib/utils";

import { ExplorePeopleCard } from "./explore-people-card";
import { ExplorePeopleDialog } from "./explore-people-dialog";
import { ExplorePeopleMasonry } from "./explore-people-masonry";
import { PeopleSearchField, PeopleSourceMark } from "./explore-people-rail";
import { ExplorePeopleDirectorySkeleton } from "./explore-people-skeleton";

const SOURCE_OPTIONS: { label: string; value: ExplorePeopleSourceFilter }[] = [
  { label: "All", value: "all" },
  { label: "asocialmedia", value: "asm" },
  { label: "Bluesky", value: "bluesky" },
  { label: "Mastodon", value: "mastodon" },
];

interface FollowOverride {
  followers: number;
  isFollowing: boolean;
}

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

class DirectoryError extends Error {
  readonly page: ExplorePeopleResponse;
  constructor(page: ExplorePeopleResponse) {
    super("unavailable");
    this.name = "DirectoryError";
    this.page = page;
  }
}

export function useExplorePeople(enabled: boolean) {
  const { user: sessionUser } = useSession();
  const network = useNetworkSettings();
  const { goToLogin, isLoggedIn } = useRequireAuth();

  const [query, setQuery] = useState("");
  const debouncedQuery = useDebounce(query.trim(), 300);
  const [sourceFilter, setSourceFilter] =
    useState<ExplorePeopleSourceFilter>("all");
  const [newOnly, setNewOnly] = useState(false);
  const [followingOnly, setFollowingOnly] = useState(false);
  const [selectedPerson, setSelectedPerson] = useState<ExplorePerson | null>(
    null
  );
  const queryClient = useQueryClient();

  const queryKey = useMemo(
    () => [
      "explore-people",
      sessionUser?.id ?? "guest",
      network.scope,
      debouncedQuery,
      sourceFilter,
      newOnly,
      followingOnly,
    ],
    [
      sessionUser?.id,
      network.scope,
      debouncedQuery,
      sourceFilter,
      newOnly,
      followingOnly,
    ]
  );

  const preferencesFailed = !network.ready && network.isError;
  const peopleQuery = useInfiniteQuery({
    enabled: enabled && network.ready,
    getNextPageParam: (page: ExplorePeopleResponse) =>
      page.nextCursor ?? undefined,
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam, signal }) => {
      const params = new URLSearchParams({
        federated: "1",
        limit: String(DEFAULT_EXPLORE_PEOPLE_LIMIT),
        source: sourceFilter,
      });
      if (debouncedQuery) {
        params.set("q", debouncedQuery);
      }
      if (newOnly) {
        params.set("newOnly", "1");
      }
      if (followingOnly && isLoggedIn) {
        params.set("followingOnly", "1");
      }
      if (pageParam) {
        params.set("cursor", pageParam);
      } else {
        params.set("includeNewJoins", "1");
      }
      const response = await fetch(`/api/explore/people?${params.toString()}`, {
        cache: "no-store",
        signal,
      });
      if (!response.ok) {
        const body: unknown = await response.json().catch(() => null);
        const partial = explorePeopleResponseSchema.safeParse(body);
        if (!pageParam && partial.success && partial.data.newJoins) {
          throw new DirectoryError(partial.data);
        }
        const code =
          body && typeof body === "object" && "error" in body
            ? String(body.error)
            : "unavailable";
        throw new Error(code);
      }
      return explorePeopleResponseSchema.parse(await response.json());
    },
    queryKey,
    refetchOnWindowFocus: false,
    retry: (failureCount, error) => {
      if (
        error instanceof Error &&
        ["authentication_required", "invalid_query", "rate_limited"].includes(
          error.message
        )
      ) {
        return false;
      }
      return failureCount < 1;
    },
    staleTime: 30_000,
  });

  const { refetch } = peopleQuery;
  const warming =
    peopleQuery.data?.pages[0]?.mastodonPending &&
    peopleQuery.data.pages.length <= 2;
  // One delayed retry per active cold query. An unchanged empty response cannot restart the timer.
  useEffect(() => {
    if (!enabled || !warming) {
      return;
    }
    const timeout = setTimeout(() => {
      if (
        document.visibilityState === "visible" &&
        queryClient.getQueryState(queryKey)?.fetchStatus === "idle"
      ) {
        void refetch({ cancelRefetch: false });
      }
    }, 9000);
    return () => clearTimeout(timeout);
  }, [enabled, warming, refetch, queryClient, queryKey]);

  useFeedRecovery({
    enabled:
      enabled && Boolean(peopleQuery.data) && Boolean(peopleQuery.hasNextPage),
    failed: peopleQuery.isFetchNextPageError,
    fetching: peopleQuery.isFetching,
    resetKey: JSON.stringify(queryKey),
    retry: () => peopleQuery.fetchNextPage({ cancelRefetch: false }),
    updatedAt: peopleQuery.dataUpdatedAt,
  });

  const people = useMemo(() => {
    const deduped = new Map<string, ExplorePerson>();
    for (const page of peopleQuery.data?.pages ?? []) {
      for (const person of page.items) {
        const key = personKey(person);
        if (!deduped.has(key)) {
          deduped.set(key, person);
        }
      }
    }
    return [...deduped.values()];
  }, [peopleQuery.data]);

  const unavailableSources = useMemo(() => {
    const set = new Set<ExplorePersonSource>();
    for (const page of peopleQuery.data?.pages ?? []) {
      for (const source of page.unavailableSources) {
        set.add(source);
      }
    }
    return [...set];
  }, [peopleQuery.data]);

  const firstPage =
    peopleQuery.data?.pages[0] ??
    (peopleQuery.error instanceof DirectoryError
      ? peopleQuery.error.page
      : undefined);
  const newJoins = firstPage?.newJoins ?? [];
  const newJoinsTotal = firstPage?.newJoinsTotal ?? newJoins.length;
  const asmCount = people.filter((person) => person.source === "asm").length;
  const mastodonCount = people.filter(
    (person) => person.source === "mastodon"
  ).length;
  const blueskyCount = people.length - asmCount - mastodonCount;

  const hasActiveFilters =
    query.trim().length > 0 ||
    sourceFilter !== "all" ||
    newOnly ||
    followingOnly;

  const clearFilters = useCallback(() => {
    setQuery("");
    setSourceFilter("all");
    setNewOnly(false);
    setFollowingOnly(false);
  }, []);

  const toggleFollowingFilter = useCallback(() => {
    if (!isLoggedIn) {
      goToLogin();
      return;
    }
    setFollowingOnly((value) => !value);
  }, [goToLogin, isLoggedIn]);

  const previewPerson =
    selectedPerson &&
    (people.find((person) => personKey(person) === personKey(selectedPerson)) ??
      newJoins.find(
        (person) => personKey(person) === personKey(selectedPerson)
      ) ??
      selectedPerson);

  const setFollowState = useCallback(
    (person: ExplorePerson, next: FollowOverride) => {
      const key = personKey(person);
      queryClient.setQueriesData<InfiniteData<ExplorePeopleResponse>>(
        {
          queryKey: ["explore-people", sessionUser?.id ?? "guest"],
          type: "active",
        },
        (data) =>
          data && {
            ...data,
            pages: data.pages.map((page) => ({
              ...page,
              items: updatePeopleFollow(page.items, key, next),
              newJoins:
                page.newJoins && updatePeopleFollow(page.newJoins, key, next),
            })),
          }
      );
      // A successful unfollow can remove an open preview from the Following results.
      setSelectedPerson((current) =>
        current && personKey(current) === key
          ? {
              ...current,
              followers: next.followers,
              following: next.isFollowing,
            }
          : current
      );
    },
    [queryClient, sessionUser?.id]
  );

  const retry = useCallback(() => {
    if (!network.ready) {
      void network.refetch();
      return;
    }
    if (peopleQuery.isFetchNextPageError && peopleQuery.hasNextPage) {
      void peopleQuery.fetchNextPage({ cancelRefetch: false });
      return;
    }
    void peopleQuery.refetch();
  }, [network, peopleQuery]);

  return {
    asmCount,
    blueskyCount,
    mastodonCount,
    clearFilters,
    debouncedQuery,
    followingOnly,
    hasActiveFilters,
    hasNextPage: Boolean(peopleQuery.hasNextPage),
    isError: preferencesFailed || peopleQuery.isError,
    isFetching: peopleQuery.isFetching,
    isFetchingNextPage: peopleQuery.isFetchingNextPage,
    isPending: !preferencesFailed && (peopleQuery.isPending || !network.ready),
    loadMore: () => {
      if (
        peopleQuery.hasNextPage &&
        !peopleQuery.isFetching &&
        peopleQuery.status !== "error"
      ) {
        void peopleQuery.fetchNextPage({ cancelRefetch: false });
      }
    },
    newJoins,
    newJoinsError:
      preferencesFailed ||
      (firstPage?.newJoinsUnavailable ?? (!firstPage && peopleQuery.isError)),
    newJoinsLoading: !preferencesFailed && peopleQuery.isPending && !firstPage,
    newJoinsTotal,
    newOnly,
    people,
    previewPerson,
    query,
    queryError: preferencesFailed ? network.error : peopleQuery.error,
    queryKeySignature: JSON.stringify(queryKey),
    refetchAll: () => {
      if (network.ready) {
        void peopleQuery.refetch();
      } else {
        void network.refetch();
      }
    },
    retry,
    setFollowState,
    setNewOnly,
    setPreviewPerson: setSelectedPerson,
    setQuery,
    setSourceFilter,
    sourceFilter,
    toggleFollowingFilter,
    unavailableSources,
  };
}

export type ExplorePeopleController = ReturnType<typeof useExplorePeople>;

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
        <div className="xl:hidden">
          <PeopleSearchField onQueryChange={setQuery} query={query} />
        </div>

        <div
          aria-label="Directory controls"
          className="flex flex-col gap-2.5 @min-[690px]:flex-row @min-[690px]:items-center @min-[690px]:justify-between"
          role="toolbar"
        >
          <output aria-live="polite" className="sr-only">
            {people.length} {people.length === 1 ? "person" : "people"} shown
          </output>

          <fieldset className="segmented-3d m-0 grid w-full grid-cols-2 items-center gap-0.5 rounded-2xl! border-0 p-1 @min-[440px]:flex @min-[440px]:rounded-full! @min-[690px]:inline-flex @min-[690px]:w-auto">
            <legend className="sr-only">Filter by network</legend>
            {SOURCE_OPTIONS.map((option) => {
              const active = sourceFilter === option.value;
              return (
                <button
                  aria-label={option.label}
                  aria-pressed={active}
                  className={cn(
                    "focus-visible:ring-ring inline-flex h-8 flex-auto cursor-pointer items-center justify-center gap-1.5 rounded-full px-2.5 text-xs leading-none font-semibold whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:outline-none @min-[690px]:flex-none @min-[690px]:px-3",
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
                  <span>{option.label}</span>
                </button>
              );
            })}
          </fieldset>

          <div className="flex flex-wrap items-center gap-1.5 @min-[690px]:shrink-0 @min-[690px]:justify-end">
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
