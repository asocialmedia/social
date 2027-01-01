import {
  includesNativeSource,
  isFeedPromotion,
  networkPostAllowed,
  networkPostRecommended,
} from "@asm/protocols/discovery";
import { mergeGustPosts } from "@asm/ui/lib/merge-gust-posts";
// The reel's data hook, ported from web's client-gusts useInfiniteQuery +
// useNewContentProbe. Pages come from /api/gusts (first page by deep link or
// head, later pages by cursor), flatten through mergeGustPages (dedupe,
// video-only, hidden ids out), and keep loading while a page yields no
// playable gust but more exist. Transient failures retry with backoff; a
// failed first load surfaces as an error state (web silently shows the empty
// panel). The shared stream signals Following head changes (web probes no
// other tab, and never a deep link), and its finds are prepended when the
// pill is tapped.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { authClient } from "@/features/auth/lib/auth-client";
import { readExternal } from "@/features/feed/lib/external-interactions";
import { externalPostView } from "@/features/feed/lib/external-post-view";
import { FeedApiError } from "@/features/feed/lib/feed-api";
import { subscribeFeedReads } from "@/features/feed/lib/feed-events";
import type { FeedPost, PostsPage } from "@/features/feed/lib/feed-types";
import { findUnseenItems } from "@/features/feed/lib/feed-types";
import {
  useExternalExclusions,
  useFeedSourceStore,
} from "@/features/feed/state/feed-source-store";
import { useBlueskyFeed } from "@/features/feed/state/use-bluesky-feed";
import { useBoundedSourcePending } from "@/features/feed/state/use-bounded-source-pending";
import { HttpError, withRetry } from "@/features/media-upload/lib/retry";
import type { NetworkRequestContext } from "@/features/network/lib/network-query";
import { useNetworkSettings } from "@/features/network/state/use-network-settings";
import { useProtocolResource } from "@/features/network/state/use-protocol-resource";
import { mobileMark } from "@/lib/lifecycle/mobile-performance";
import { logInfo, logWarn } from "@/lib/lifecycle/telemetry";
import { useScreenForeground } from "@/lib/lifecycle/use-screen-foreground";
import { getApiBaseUrl } from "@/lib/network/api-env";

import {
  cachedGustHead,
  gustHeadKey,
  gustHeads,
  readGustHead,
} from "../lib/gust-head";
import { gustPagingState } from "../lib/gust-sources";
import type { GustRetrySource } from "../lib/gust-sources";
import {
  fetchGustsPage,
  gustFeedSource,
  isPlayableGust,
  mergeGustPages,
} from "../lib/gusts-api";
import type { GustTab, GustsQuery } from "../lib/gusts-api";

type Status = "error" | "loading" | "ready";

async function loadPage(
  query: GustsQuery,
  network: NetworkRequestContext
): Promise<PostsPage> {
  const apiBase = getApiBaseUrl();
  return await withRetry(
    async () => {
      const cookie = await authClient.getCookie();
      try {
        return await fetchGustsPage(query, { apiBase, cookie, network });
      } catch (error) {
        // Map the feed error onto HttpError so a 4xx is not retried.
        if (error instanceof FeedApiError) {
          throw new HttpError(error.message, error.status);
        }
        throw error;
      }
    },
    {
      attempts: 3,
      baseMs: 600,
      onRetry: (error, attempt, delayMs) =>
        logWarn("gusts.page_retry", {
          attempt,
          delayMs,
          status: error instanceof HttpError ? error.status : 0,
        }),
    }
  );
}

function reason(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function useAsmGustsFeed(options: {
  // Held until the session resolves, so a signed-in viewer never pays for
  // a guest fetch that is thrown away a moment later.
  enabled: boolean;
  foreground: boolean;
  initialId: string | null;
  tab: GustTab;
  userId: string | null;
}) {
  const { enabled, foreground, initialId, tab, userId } = options;
  const network = useNetworkSettings();
  const personalized = tab === "personalized" && !initialId;
  const following = tab === "following" && !initialId;
  const headKey = gustHeadKey(getApiBaseUrl(), userId, tab, network.request);
  const feedKey = JSON.stringify([headKey, initialId]);
  const warm =
    enabled && network.ready && !initialId ? cachedGustHead(headKey) : null;
  const [pages, setPages] = useState<PostsPage[]>(() => (warm ? [warm] : []));
  const [status, setStatus] = useState<Status>(warm ? "ready" : "loading");
  const [fetchingNext, setFetchingNext] = useState(false);
  // A later page failed after its retries. Web's isFetchNextPageError: the
  // reel stops auto-paging this source until the reader retries it.
  const [pageError, setPageError] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [hiddenIds, setHiddenIds] = useState<ReadonlySet<string>>(
    () => new Set()
  );
  const [newItems, setNewItems] = useState<FeedPost[]>([]);
  // The key a load was started for; late responses for an old key drop.
  const keyRef = useRef(feedKey);
  const fetchingRef = useRef(false);
  // Bumped by every refresh: an in-flight fetchNext started before the
  // refresh must not append its stale page onto the fresh list.
  const refreshGenRef = useRef(0);
  // Synchronous mirror of `refreshing`: refreshing and loading-more are
  // mutually exclusive by construction, so a fetchNext racing a refresh
  // no-ops instead of interleaving pages.
  const refreshingRef = useRef(false);

  const nextCursor = pages.at(-1)?.nextCursor ?? null;
  const posts = useMemo(
    () => mergeGustPages(pages, hiddenIds),
    [hiddenIds, pages]
  );

  const loadFirst = useCallback(
    async (mode: "initial" | "refresh") => {
      const key = feedKey;
      const startedAt = Date.now();
      try {
        const load = () =>
          loadPage({ following, initialId, personalized }, network.request);
        const page = initialId
          ? await load()
          : await readGustHead(headKey, load, mode === "refresh");
        if (keyRef.current !== key) {
          return;
        }
        setPages([page]);
        setNewItems([]);
        setPageError(false);
        setStatus("ready");
        logInfo(mode === "refresh" ? "gusts.refreshed" : "gusts.loaded", {
          count: page.posts.length,
          deepLink: Boolean(initialId),
          ms: Date.now() - startedAt,
          personalized,
        });
      } catch (error) {
        if (keyRef.current !== key) {
          return;
        }
        logWarn("gusts.load_failed", { mode, reason: reason(error) });
        if (mode === "initial") {
          setStatus("error");
        }
      }
    },
    [feedKey, headKey, following, initialId, personalized, network.request]
  );

  // A new tab, deep link or identity starts over from the first page.
  useEffect(() => {
    keyRef.current = feedKey;
    if (!enabled || !network.ready) {
      return;
    }
    const page = initialId ? null : cachedGustHead(headKey);
    mobileMark("warm.gust.open", { hit: Boolean(page), tab });
    fetchingRef.current = false;
    // oxlint-disable-next-line react/set-state-in-effect -- a new feed key resets the reel before its first page loads
    setPages(page ? [page] : []);
    // oxlint-disable-next-line react/set-state-in-effect -- same reset as above
    setStatus(page ? "ready" : "loading");
    // oxlint-disable-next-line react/set-state-in-effect -- same reset as above
    setFetchingNext(false);
    // oxlint-disable-next-line react/set-state-in-effect -- same reset as above
    setPageError(false);
    if (!page) {
      void loadFirst("initial");
    }
    setNewItems([]);
    setHiddenIds(new Set());
    return () => {
      keyRef.current = "";
    };
  }, [enabled, feedKey, loadFirst, network.ready, headKey, initialId, tab]);

  const fetchNext = useCallback(async () => {
    if (fetchingRef.current || refreshingRef.current || !nextCursor) {
      return;
    }
    fetchingRef.current = true;
    setFetchingNext(true);
    const key = feedKey;
    const generation = refreshGenRef.current;
    // No finally: the React Compiler rejects try/finally, so the reset is
    // written out on both paths (same reason as update-gate.ts).
    try {
      const page = await loadPage(
        {
          cursor: nextCursor,
          following,
          initialId,
          personalized,
        },
        network.request
      );
      // A stale settle always clears the flags: the old code only reset them
      // inside the key match, so a key change mid-flight left fetchingNext
      // true until the next key change rearmed it.
      fetchingRef.current = false;
      setFetchingNext(false);
      if (keyRef.current !== key || refreshGenRef.current !== generation) {
        return;
      }
      setPages((current) => [...current, page]);
      setPageError(false);
    } catch (error) {
      logWarn("gusts.page_failed", { reason: reason(error) });
      fetchingRef.current = false;
      setFetchingNext(false);
      if (keyRef.current !== key || refreshGenRef.current !== generation) {
        return;
      }
      setPageError(true);
    }
  }, [
    feedKey,
    following,
    initialId,
    nextCursor,
    personalized,
    network.request,
  ]);

  // Web keeps paging while the list is empty but more exist (a page of
  // only moderated or video-less posts).
  useEffect(() => {
    if (status === "ready" && posts.length === 0 && nextCursor && !pageError) {
      // oxlint-disable-next-line react/set-state-in-effect -- auto-drain: an empty ready page with a cursor pages on, exactly like web
      void fetchNext();
    }
  }, [fetchNext, nextCursor, pageError, posts.length, status]);

  const refresh = useCallback(async () => {
    refreshGenRef.current += 1;
    refreshingRef.current = true;
    setRefreshing(true);
    await loadFirst("refresh");
    refreshingRef.current = false;
    setRefreshing(false);
  }, [loadFirst]);

  const retry = useCallback(() => {
    setStatus("loading");
    void loadFirst("initial");
  }, [loadFirst]);

  // Follow the shared, foreground-only feed stream. Deep links stay fixed.
  const knownIds = useMemo(
    () => new Set(posts.map((post) => post.id)),
    [posts]
  );
  const knownRef = useRef(knownIds);
  useEffect(() => {
    knownRef.current = knownIds;
  }, [knownIds]);
  useEffect(() => {
    // Web probes the head only on Following: For you and Latest are ranked
    // or rolling, so a "new" head there is noise and costs a request a turn.
    if (!enabled || !foreground || !following || status !== "ready") {
      return;
    }
    const key = feedKey;
    let cancelled = false;
    const probe = async () => {
      try {
        const head = await readGustHead(
          headKey,
          () => loadPage({ following, personalized }, network.request),
          true
        );
        if (
          cancelled ||
          keyRef.current !== key ||
          knownRef.current.size === 0
        ) {
          return;
        }
        const fresh = findUnseenItems(
          head.posts.filter(isPlayableGust),
          knownRef.current
        );
        setNewItems(fresh);
      } catch (error) {
        logWarn("gusts.probe_failed", { reason: reason(error) });
      }
    };
    const stop = subscribeFeedReads(
      userId ?? undefined,
      "asm",
      probe,
      network.locale,
      undefined,
      gustHeads.read(headKey).fetchedAt
    );
    return () => {
      cancelled = true;
      stop();
    };
  }, [
    feedKey,
    headKey,
    following,
    personalized,
    status,
    enabled,
    foreground,
    userId,
    network.request,
    network.locale,
  ]);

  const showNewItems = useCallback(() => {
    if (newItems.length === 0) {
      return;
    }
    logInfo("gusts.new_shown", { count: newItems.length });
    setPages((current) => [{ nextCursor: null, posts: newItems }, ...current]);
    setNewItems([]);
  }, [newItems]);

  const hide = useCallback(
    (postId: string) => {
      gustHeads.markStale(headKey);
      setHiddenIds((current) => new Set([...current, postId]));
    },
    [headKey]
  );

  const unhide = useCallback((postId: string) => {
    setHiddenIds((current) => {
      const next = new Set(current);
      next.delete(postId);
      return next;
    });
  }, []);

  return {
    fetchNext,
    fetchingNext,
    hasNextPage: nextCursor !== null,
    hide,
    newItems,
    pageError,
    posts,
    refresh,
    refreshing,
    retry,
    showNewItems,
    status,
    unhide,
  };
}

export function useGustsFeed(options: {
  enabled: boolean;
  initialId: string | null;
  tab: GustTab;
  userId: string | null;
}) {
  const network = useNetworkSettings();
  const foreground = useScreenForeground();
  const selectedSource = useFeedSourceStore((state) => state.source);
  const source = gustFeedSource(selectedSource, options.initialId);
  const exclusions = useExternalExclusions(network.viewer);
  const externalId =
    options.initialId &&
    (source === "mastodon" || options.initialId.startsWith("at://"))
      ? options.initialId
      : null;
  const asm = useAsmGustsFeed({
    ...options,
    foreground,
    enabled: options.enabled && !externalId && includesNativeSource(source),
    initialId: externalId ? null : options.initialId,
  });
  const remote = useBlueskyFeed(
    options.tab === "personalized" ? "personalized" : "latest",
    foreground && options.enabled && !options.initialId && source !== "asm",
    options.userId ?? undefined,
    options.tab === "following",
    {
      content: "video",
      mixed: source === "all",
      mastodonOnly: source === "mastodon",
    }
  );
  const detail = useProtocolResource(
    `gust-detail:${network.viewer}:${externalId}`,
    (signal) => readExternal(externalId ?? "", undefined, signal),
    Boolean(externalId && options.enabled)
  );
  const key = `${network.viewer}:${network.scope}:${network.locale}:${options.tab}:${options.initialId}:${source}`;
  const [order, setOrder] = useState<{ key: string; ids: string[] }>({
    ids: [],
    key: "",
  });
  let candidates = [
    ...(includesNativeSource(source) ? asm.posts : []),
    ...(source === "asm" ? [] : remote.posts.map(externalPostView)),
  ];
  if (externalId) {
    candidates = detail.data?.post ? [externalPostView(detail.data.post)] : [];
  }
  const eligible = candidates
    .filter(
      (post) =>
        network.ready &&
        (options.initialId || !isFeedPromotion(post)) &&
        (!post.external ||
          (!exclusions.has(`post:${post.id}`) &&
            !exclusions.has(`author:${post.external.author.id}`))) &&
        (options.initialId || options.tab === "following"
          ? networkPostAllowed(
              post,
              network.settings.preferences,
              network.settings.topicScope
            )
          : networkPostRecommended(
              post,
              network.settings.preferences,
              network.settings.topicScope
            ))
    )
    .map((post) => ({ ...post, isGust: true }));
  const pending = useBoundedSourcePending(
    options.enabled &&
      !options.initialId &&
      source === "all" &&
      (asm.status === "loading" || remote.status === "loading")
  );
  const playable = eligible.filter((post) =>
    post.attachments?.some((media) => media.type === "VIDEO")
  );
  const posts = mergeGustPosts(
    order.key === key ? order.ids.map((id) => ({ id })) : [],
    playable.filter((post) => !post.external),
    playable.filter((post) => post.external),
    pending
  );
  if (
    order.key !== key ||
    posts.length !== order.ids.length ||
    posts.some((post, index) => post.id !== order.ids[index])
  ) {
    setOrder({ key, ids: posts.map((post) => post.id) });
  }
  const bothFailed =
    (!includesNativeSource(source) || asm.status === "error") &&
    (source === "asm" || remote.status === "error");
  let status: Status = "loading";
  if (externalId) {
    if (detail.data) {
      status = "ready";
    } else if (detail.error) {
      status = "error";
    }
  } else if (
    posts.length ||
    ((!includesNativeSource(source) || asm.status !== "loading") &&
      (source === "asm" || remote.status !== "loading"))
  ) {
    status = "ready";
  }
  if (
    (!network.ready && network.error) ||
    (!externalId && !posts.length && bothFailed)
  ) {
    status = "error";
  }
  // Web's retrySources: each source's failure and retry stand alone, so a
  // Bluesky outage leaves ASM gusts playing and vice versa. A failed later
  // page retries its own cursor; a failed first load starts that source over.
  const asmEnabled = !externalId && includesNativeSource(source);
  const remoteEnabled = !options.initialId && source !== "asm";
  const remotePageError = remote.status === "error" && remote.pages.length > 0;
  const sources: GustRetrySource[] = [
    {
      enabled: asmEnabled,
      handleRetry: () => {
        if (asm.pageError) {
          void asm.fetchNext();
        } else {
          asm.retry();
        }
      },
      hasError: asm.status === "error" || asm.pageError,
      hasNextPage: asm.hasNextPage,
      isFetching: asm.status === "loading" || asm.fetchingNext,
      isFetchingNextPage: asm.fetchingNext,
      label: "ASM",
      pageError: asm.pageError,
    },
    {
      enabled: remoteEnabled,
      handleRetry: () => {
        void remote.retry();
      },
      hasError: remote.status === "error",
      hasNextPage: remote.hasMore,
      isFetching: remote.status === "loading" || remote.loadingMore,
      isFetchingNextPage: remote.loadingMore,
      label: (
        {
          asm: "ASM",
          all: "External",
          bluesky: "Bluesky",
          mastodon: "Mastodon",
        } as const
      )[source],
      pageError: remotePageError,
    },
  ];
  const paging = gustPagingState(sources);
  return {
    ...asm,
    canFetchNextPage: !externalId && paging.canFetchNextPage,
    error:
      (network.ready ? null : network.error) ?? detail.error ?? remote.error,
    // Auto-paging skips a source whose last page failed (web's fetchNextPage
    // guard), so a dead source is not hammered while its peer pages on.
    fetchNext: async () => {
      if (externalId) {
        return;
      }
      await Promise.all([
        asmEnabled && !asm.pageError ? asm.fetchNext() : undefined,
        remoteEnabled && !remotePageError ? remote.fetchNext() : undefined,
      ]);
    },
    fetchingNext: asm.fetchingNext || remote.loadingMore,
    hasNextPage:
      !externalId &&
      ((includesNativeSource(source) && asm.hasNextPage) ||
        (source !== "asm" && remote.hasMore)),
    // Web surfaces new gusts only on Following: its own clips pass the
    // Following filter, Bluesky heads pass the recommendation filter.
    newItems:
      options.tab === "following" && !options.initialId
        ? [
            ...(includesNativeSource(source) ? asm.newItems : []).filter(
              (post) =>
                !isFeedPromotion(post) &&
                networkPostAllowed(
                  post,
                  network.settings.preferences,
                  network.settings.topicScope
                )
            ),
            ...(source === "asm"
              ? []
              : remote.newItems
                  .map(externalPostView)
                  .filter((post) =>
                    networkPostRecommended(
                      post,
                      network.settings.preferences,
                      network.settings.topicScope
                    )
                  )),
          ]
        : [],
    pageError: !externalId && paging.pageError,
    posts,
    refresh: async () => {
      if (!network.ready) {
        await network.refetch();
        return;
      }
      if (externalId) {
        await detail.refetch();
        return;
      }
      await Promise.all([
        includesNativeSource(source) ? asm.refresh() : undefined,
        source === "asm" ? undefined : remote.refresh(),
      ]);
      // Reset after both sources settle so stale pages cannot reclaim the head.
      setOrder((current) => (current.key === key ? { ids: [], key } : current));
    },
    retry: () => {
      if (!network.ready) {
        void network.refetch();
        return;
      }
      if (externalId) {
        void detail.refetch();
      } else {
        if (includesNativeSource(source)) {
          asm.retry();
        }
        if (source !== "asm") {
          void remote.refresh();
        }
      }
    },
    showNewItems: () => {
      asm.showNewItems();
      remote.acceptNew();
      setOrder({ ids: [], key });
    },
    sources: externalId ? [] : sources,
    status,
  };
}
