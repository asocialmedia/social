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
import type { InfiniteData } from "@tanstack/react-query";
import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useState } from "react";

import { useSession } from "@/app/(main)/session-provider";
import { useRequireAuth } from "@/hooks/auth/use-require-auth";
import { useFeedRecovery } from "@/hooks/feed/use-feed-recovery";
import { useNetworkSettings } from "@/hooks/feed/use-network-settings";
import useDebounce from "@/hooks/use-debounce";

interface FollowOverride {
  followers: number;
  isFollowing: boolean;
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
