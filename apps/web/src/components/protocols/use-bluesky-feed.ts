"use client";

import {
  externalSubscription,
  readDiscoveryPage,
  warmDiscoveryHead,
  readDiscoveryWindow,
  isExternalTrendingPost,
} from "@asm/protocols/discovery";
import type {
  DiscoveryContent,
  DiscoveryMode,
  DiscoveryPage,
} from "@asm/protocols/discovery";
import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import type { InfiniteData } from "@tanstack/react-query";
import { decodeJwt } from "jose";
import { useEffect, useMemo, useState } from "react";

import { useDiscoveryLocale } from "@/hooks/feed/use-discovery-locale";
import { useFeedEvents } from "@/hooks/feed/use-feed-events";
import { useFeedExposures } from "@/hooks/feed/use-feed-exposures";
import { useFeedRecovery } from "@/hooks/feed/use-feed-recovery";
import { useNetworkSettings } from "@/hooks/feed/use-network-settings";
import { useNewContentProbe } from "@/hooks/feed/use-new-content-probe";
import {
  FEED_QUERY_BEHAVIOR,
  markFeedHeadRead,
  readFeedHeadUpdatedAt,
} from "@/lib/posts/feed-cache";
import {
  externalNetworkPostAllowed,
  externalNetworkPostRecommended,
} from "@/lib/posts/network-content-policy";
import { restoredFeedIds } from "@/lib/posts/persisted-feeds";
import {
  initialDiscoveryPosition,
  readProgressiveDiscovery,
} from "@/lib/protocols/progressive-discovery";
import type {
  DiscoveryPosition,
  ProgressiveDiscoveryPage,
} from "@/lib/protocols/progressive-discovery";
import { useExternalExclusions } from "@/store/feed-source-store";

const EMPTY_EXPOSURES = new Set<string>();

// This is only a freshness hint. The events route verifies the signature and viewer.
function needsFreshReceipt(token: string) {
  try {
    const { exp } = decodeJwt(token);
    return !exp || exp * 1000 <= Date.now() + 30_000;
  } catch {
    return true;
  }
}

export function useBlueskyFeed(
  mode: DiscoveryMode,
  enabled: boolean,
  viewer = "guest",
  content: DiscoveryContent = "all",
  following = false,
  surface: "home" | "explore" = "home",
  selection: boolean | "mastodon" = false
) {
  const mastodonOnly = selection === "mastodon";
  const mixed = Boolean(selection);
  const queryClient = useQueryClient();
  const excluded = useExternalExclusions(viewer);
  const { locale, ready } = useDiscoveryLocale();
  const network = useNetworkSettings();
  const profile = network.settings.preferences.activeProfileId;
  const progressive = !mastodonOnly && !following && mode !== "latest";
  let exposureSurface: "home" | "gusts" | "explore" =
    content === "video" ? "gusts" : "home";
  if (surface === "explore") {
    exposureSurface = "explore";
  }
  const exposures = useFeedExposures(viewer, exposureSurface, mode);
  const oppositeSeen = mode === "latest" ? EMPTY_EXPOSURES : exposures;
  const queryKey = useMemo(
    () => [
      following ? "bluesky-following" : "bluesky-discovery",
      mode,
      viewer,
      locale,
      network.scope,
      content,
      "progressive-v9",
      surface,
      ...(mixed ? [mastodonOnly ? "mastodon" : "mixed"] : []),
    ],
    [
      following,
      mode,
      viewer,
      locale,
      network.scope,
      content,
      surface,
      mixed,
      mastodonOnly,
    ]
  );
  const recoveryScope = JSON.stringify(queryKey);
  const warmScope = JSON.stringify([viewer, network.scope]);
  const [recovery, setRecovery] = useState<{
    pageStatus?: DiscoveryPage["sourceStatus"];
    scope: string;
    retryAt: number;
  }>();
  const query = useInfiniteQuery({
    ...FEED_QUERY_BEHAVIOR,
    enabled: enabled && ready && network.ready,
    getNextPageParam: (
      lastPage: DiscoveryPage & Partial<ProgressiveDiscoveryPage>
    ) => {
      if (lastPage.sourceStatus) {
        return;
      }
      if (progressive) {
        return lastPage.nextPosition ?? undefined;
      }
      return lastPage.cursor
        ? { ...initialDiscoveryPosition, cursor: lastPage.cursor }
        : undefined;
    },
    initialPageParam: initialDiscoveryPosition as DiscoveryPosition,
    queryFn: ({
      pageParam,
      signal,
    }): Promise<DiscoveryPage & Partial<ProgressiveDiscoveryPage>> => {
      const options = {
        warmScope,
        content,
        cursor: pageParam.cursor,
        following,
        locale,
        mixed,
        federated: mixed,
        mastodonOnly,
        mode,
        profile,
        signal: mixed
          ? AbortSignal.any([signal, AbortSignal.timeout(10_000)])
          : signal,
        surface,
      };
      const rememberHead = (
        page: DiscoveryPage & Partial<ProgressiveDiscoveryPage>
      ) => {
        if (
          pageParam.level === 0 &&
          !pageParam.cursor &&
          !page.sourceStatus &&
          !signal.aborted
        ) {
          markFeedHeadRead(queryClient, queryKey);
        }
        return page;
      };
      if (
        !progressive &&
        !pageParam.cursor &&
        content !== "video" &&
        !oppositeSeen.size
      ) {
        return readDiscoveryPage(options).then(rememberHead);
      }
      const current =
        queryClient.getQueryData<
          InfiniteData<DiscoveryPage, DiscoveryPosition>
        >(queryKey);
      const existingPage =
        current?.pageParams.findIndex(
          (position) =>
            position.cursor === pageParam.cursor &&
            position.level === pageParam.level &&
            position.topicPage === pageParam.topicPage
        ) ?? -1;
      const previousPages =
        existingPage >= 0
          ? current?.pages.slice(0, existingPage)
          : current?.pages;
      const known = new Set([
        ...oppositeSeen,
        ...(previousPages?.flatMap((page) =>
          page.items.map((item) => item.id)
        ) ?? []),
      ]);
      return (
        progressive
          ? readProgressiveDiscovery(
              options,
              pageParam,
              known,
              undefined,
              network.settings.preferences.profiles.find(
                (entry) => entry.id === profile
              )?.interests.length
                ? 1
                : 2
            )
          : readDiscoveryWindow(options, known)
      ).then(rememberHead);
    },
    queryKey,
    refetchOnWindowFocus: false,
    retry: false,
  });
  const deferredHead = query.data?.pages[0]?.sourceStatus;
  useEffect(() => {
    if (
      !enabled ||
      !ready ||
      !network.ready ||
      !query.isSuccess ||
      content !== "all" ||
      following ||
      surface !== "home" ||
      deferredHead
    ) {
      return;
    }
    const timer = setTimeout(() => {
      const { connection } = navigator as Navigator & {
        connection?: { saveData?: boolean; effectiveType?: string };
      };
      if (
        document.visibilityState === "hidden" ||
        navigator.onLine === false ||
        connection?.saveData ||
        connection?.effectiveType?.includes("2g")
      ) {
        return;
      }
      warmDiscoveryHead({
        content: "video",
        locale,
        mixed,
        federated: mixed,
        mastodonOnly,
        mode: viewer === "guest" ? "latest" : "personalized",
        profile,
        warmScope,
      });
    }, 900);
    return () => clearTimeout(timer);
  }, [
    enabled,
    ready,
    network.ready,
    query.isSuccess,
    deferredHead,
    content,
    following,
    surface,
    locale,
    mixed,
    mastodonOnly,
    viewer,
    profile,
    warmScope,
  ]);
  useFeedRecovery({
    enabled:
      enabled && ready && Boolean(query.data) && Boolean(query.hasNextPage),
    failed: query.isError,
    fetching: query.isFetching,
    resetKey: JSON.stringify(queryKey),
    retry: () => query.fetchNextPage({ cancelRefetch: false }),
    updatedAt: query.dataUpdatedAt,
  });
  useFeedEvents(enabled && ready && (!query.data || query.isError), () => {
    if (query.isError) {
      void (query.data && query.hasNextPage
        ? query.fetchNextPage({ cancelRefetch: false })
        : query.refetch());
    }
  });
  const failedPage = query.data?.pages.at(-1)?.sourceStatus;
  const retryAt =
    recovery?.scope === recoveryScope && recovery.pageStatus === failedPage
      ? recovery.retryAt
      : failedPage?.retryAt;
  const eventSource = externalSubscription(
    following,
    Boolean(mixed),
    Boolean(mastodonOnly)
  );
  const probe = useNewContentProbe({
    feedQueryKey: queryKey,
    enabled: enabled && network.ready && Boolean(query.data),
    eventMode: following ? undefined : mode,
    eventSource,
    fetchHead: async (signal, expired) => {
      if (mixed && retryAt && retryAt > Date.now()) {
        return [];
      }
      const head = await readDiscoveryPage({
        content,
        cursor: null,
        following,
        locale,
        mixed,
        federated: mixed,
        mastodonOnly,
        mode:
          !expired && !following && mode === "personalized" ? "latest" : mode,
        profile,
        refresh: true,
        signal: AbortSignal.any([signal, AbortSignal.timeout(18_000)]),
        surface,
      });
      if (
        !head.sourceStatus &&
        !signal.aborted &&
        (expired || mode !== "personalized" || following)
      ) {
        markFeedHeadRead(queryClient, queryKey);
      }
      if (mixed) {
        setRecovery({
          pageStatus: failedPage,
          retryAt: head.sourceStatus?.retryAt ?? 0,
          scope: recoveryScope,
        });
        if (!head.sourceStatus) {
          queryClient.setQueryData<
            InfiniteData<DiscoveryPage, DiscoveryPosition>
          >(queryKey, (current) =>
            current &&
            current.pages.length > 1 &&
            current.pages.at(-1)?.sourceStatus
              ? {
                  pageParams: current.pageParams.slice(0, -1),
                  pages: current.pages.slice(0, -1),
                }
              : undefined
          );
        }
      }
      return head.items;
    },
    filter: (post) =>
      (following || !oppositeSeen.has(post.id)) &&
      !excluded.has(`post:${post.id}`) &&
      !excluded.has(`author:${post.author.id}`) &&
      (mode !== "trending" || isExternalTrendingPost(post)) &&
      (following
        ? externalNetworkPostAllowed(
            post,
            network.settings.preferences,
            network.settings.topicScope
          )
        : externalNetworkPostRecommended(
            post,
            network.settings.preferences,
            undefined,
            network.settings.topicScope
          )),
    // Late hydration and safety verdicts can insert a post below an unchanged
    // Latest head. Compare the whole window and keep rendering chronological.
    order: following ? "newest-first" : "ranked",
    probeOnMount: !query.isFetchedAfterMount,
    readHeadUpdatedAt:
      !following && surface === "home"
        ? () => readFeedHeadUpdatedAt(queryClient, queryKey)
        : undefined,
    resetKey: `${selection}:${following}:${mode}:${viewer}:${locale}:${network.scope}:${content}:${surface}`,
    visible: query.data?.pages.flatMap((page) => page.items) ?? [],
  });
  const { refetch } = query;
  const { probeNow } = probe;
  const initialPage = (query.data?.pages.length ?? 0) <= 1;
  useEffect(() => {
    if (!enabled || !retryAt || !mixed) {
      return;
    }
    const timer = setTimeout(
      () => {
        if (initialPage) {
          setRecovery(undefined);
          void refetch();
        } else {
          void probeNow();
        }
      },
      Math.max(1000, retryAt - Date.now())
    );
    return () => clearTimeout(timer);
  }, [enabled, initialPage, mixed, probeNow, refetch, retryAt]);
  const showNewItems = () => {
    const acknowledge = mode === "personalized" && !following;
    let refreshBadge = false;
    const tokens: string[] = [];
    queryClient.setQueryData<InfiniteData<DiscoveryPage, string | null>>(
      queryKey,
      (current) => {
        if (!current?.pages.length) {
          return current;
        }
        const known = new Set(
          current.pages.flatMap((page) => page.items.map((item) => item.id))
        );
        const fresh = probe.newItems.filter((item) => {
          if (known.has(item.id)) {
            return false;
          }
          const token = item.networkRecommendationToken;
          if (acknowledge && token) {
            if (needsFreshReceipt(token)) {
              refreshBadge = true;
              return false;
            }
            tokens.push(token);
          }
          return true;
        });
        if (!fresh.length) {
          return;
        }
        const [first, ...rest] = current.pages;
        return {
          ...current,
          pages: [
            {
              ...first,
              items:
                mode === "latest"
                  ? [...fresh, ...first.items].toSorted(
                      (a, b) =>
                        Date.parse(b.createdAt) - Date.parse(a.createdAt)
                    )
                  : [...fresh, ...first.items],
            },
            ...rest,
          ],
        };
      }
    );
    probe.clearNewItems();
    if (refreshBadge) {
      void probeNow();
    }
    if (tokens.length) {
      void fetch("/api/network/events", {
        body: JSON.stringify({
          events: tokens.map((networkToken) => ({
            eventType: "FEED_DELIVERED",
            networkToken,
          })),
        }),
        headers: { "Content-Type": "application/json" },
        method: "POST",
      }).catch(() => {
        // Delivery history is best effort and must not block revealing the head.
      });
    }
  };
  // Exposures still suppress duplicates for new requests and the live pill.
  const restored = useMemo(
    () =>
      restoredFeedIds(...(query.data?.pages.map((page) => page.items) ?? [])),
    [query.data]
  );
  const displayExposures = useFeedExposures(
    viewer,
    exposureSurface,
    mode,
    restored
  );
  const data = useMemo(
    () =>
      !following && query.data
        ? {
            ...query.data,
            pages: query.data.pages.map((page) => ({
              ...page,
              items: page.items.filter(
                (item) =>
                  (mode === "latest" || !displayExposures.has(item.id)) &&
                  !excluded.has(`post:${item.id}`) &&
                  !excluded.has(`author:${item.author.id}`) &&
                  externalNetworkPostAllowed(
                    item,
                    network.settings.preferences,
                    network.settings.topicScope
                  )
              ),
            })),
          }
        : query.data,
    [
      following,
      mode,
      query.data,
      displayExposures,
      excluded,
      network.settings.preferences,
      network.settings.topicScope,
    ]
  );
  return {
    ...query,
    data,
    newItems: probe.newItems,
    probeNow: probe.probeNow,
    showNewItems,
    sourceDeferred: Boolean(mixed && retryAt),
  };
}
