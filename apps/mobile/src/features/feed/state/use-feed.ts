import {
  includesNativeSource,
  isFeedPromotion,
  networkPostAllowed,
  networkPostRecommended,
} from "@asm/protocols/discovery";
import type { FeedSource } from "@asm/protocols/discovery";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { authClient } from "@/features/auth/lib/auth-client";
// Per-tab feed data hook: infinite cursor pages, pull-refresh, the
// new-content head probe, and session dismissals with undo. Mirrors web's
// HomeFeed + useNewContentProbe behavior without React Query: fresh cache
// entries render with no network (staleTime Infinity), only explicit
// invalidation refetches, and new posts arrive through the head probe.
//
// Dismissal ("Not interested") hides by id for the session; the removed post
// data is kept in a ref so Undo restores it without a refetch, exactly like
// web's removedPostsRef.
import { useNetworkSettings } from "@/features/network/state/use-network-settings";
import { logWarn } from "@/lib/lifecycle/telemetry";
import { getApiBaseUrl } from "@/lib/network/api-env";
import { useConnectivity } from "@/lib/network/connectivity";

import type { FeedVariant } from "../lib/feed-api";
import {
  FeedApiError,
  feedHeadIdIsChangeSignal,
  fetchFeedHead,
  fetchFeedHeadId,
  fetchFeedPage,
  isRankedFeed,
} from "../lib/feed-api";
import {
  subscribeFeedForeground,
  subscribeFeedReads,
} from "../lib/feed-events";
import type { FeedPost } from "../lib/feed-types";
import {
  filterFeedPosts,
  findUnseenItems,
  findUnseenRankedItems,
  normalizePostsData,
  sortPostsNewest,
} from "../lib/feed-types";
import {
  selectBackgroundFeed,
  readScheduledHead,
  mergeScheduledHead,
} from "./background-head";
import {
  feedCache,
  feedHeadExpired,
  flattenUniquePosts,
  prependPosts,
  hydrateFeedCache,
  stageFeedHead,
  reconcileFeedHead,
  feedFetchStatus,
} from "./feed-store";

export type FeedStatus =
  | "error"
  | "idle"
  | "loading"
  | "loading-more"
  | "refreshing"
  | "success";

interface UseFeedTabOptions {
  active?: boolean;
  canOpenAtTop?: () => boolean;
  enabled: boolean;
  source?: FeedSource;
  userId: string | undefined;
  variant: FeedVariant;
}

export function useFeedTab({
  active: activeOverride,
  canOpenAtTop,
  enabled: requestedEnabled,
  source = "all",
  userId,
  variant,
}: UseFeedTabOptions): {
  cacheKey: string;
  clearNewItems: () => void;
  incomingIds: ReadonlySet<string>;
  dismissPost: (postId: string) => void;
  error: string | null;
  fetchNext: () => void;
  openArchive: (() => void) | null;
  opening: boolean;
  hasMore: boolean;
  sparseTail: boolean;
  newItems: FeedPost[];
  posts: FeedPost[];
  respectInterests: boolean;
  refresh: () => void;
  revalidate: () => void;
  showNewPosts: (ids?: ReadonlySet<string>) => void;
  status: FeedStatus;
  undoDismiss: (postId: string) => void;
} {
  const network = useNetworkSettings({ homePreview: true });
  const enabled = requestedEnabled && network.ready;
  const active = (activeOverride ?? enabled) && network.ready;
  const request = useMemo(
    () =>
      variant === "following" || !includesNativeSource(source)
        ? network.request
        : { ...network.request, source },
    [network.request, source, variant]
  );
  const respectInterests =
    variant !== "following" && variant !== "latest" && source !== "asm";
  const policy = respectInterests ? networkPostRecommended : networkPostAllowed;
  const visible = useCallback(
    (post: FeedPost) =>
      (network.ready || network.previewing) &&
      !isFeedPromotion(post) &&
      policy(post, network.settings.preferences, network.settings.topicScope),
    [
      network.ready,
      network.previewing,
      network.settings.preferences,
      network.settings.topicScope,
      policy,
    ]
  );
  const cacheKey = `${variant}:${userId ?? "guest"}:${network.previewScope ?? network.scope}:${network.locale}${source === "asm" && variant !== "following" ? ":asm" : ""}`;
  useEffect(() => {
    if (active && userId) {
      selectBackgroundFeed(
        enabled && includesNativeSource(source)
          ? { cacheKey, userId, variant, network: request }
          : null
      );
    }
  }, [active, userId, cacheKey, enabled, request, source, variant]);
  const [, setTick] = useState(0);
  const [dismissedIds, setDismissedIds] = useState<ReadonlySet<string>>(
    () => new Set()
  );
  const [newItems, setNewItems] = useState<FeedPost[]>([]);
  const bufferNewPosts = useCallback((incoming: FeedPost[]) => {
    if (incoming.length) {
      setNewItems((pending) =>
        flattenUniquePosts([incoming, pending]).slice(0, 100)
      );
    }
  }, []);
  const [incomingIds, setIncomingIds] = useState<ReadonlySet<string>>(
    () => new Set()
  );
  const removedPostsRef = useRef(new Map<string, FeedPost>());
  // The in-flight cache key: a session upgrade mid-fetch (guest key to user
  // key) must not swallow the second fetch, so the guard is per key rather
  // than a single boolean.
  const inflightKeys = useRef(new Set<string>());
  // The key that currently owns this hook: a stale replace that settles
  // after disable or a guest-to-user re-key must not start a probe for an
  // inactive key (it would stop the live probe and leak wrong-feed items
  // into newItems).
  const activeKeyRef = useRef<string | null>(null);
  // Only the opening read may complete a disk preview. Once the reader
  // interacts or leaves, a late response belongs in the new-post buffer.
  const [settledKey, setSettledKey] = useState<string | null>(null);
  const firstActivation = useRef<string | null>(null);
  const openingKey = useRef<string | null>(null);
  // Only a live read by this mounted neighbour may skip the opening fetch.
  // Restored snapshots must still reconcile with the server on a cold open.
  const preparedKey = useRef<string | null>(null);
  const openingAtTop = useCallback(
    (key: string) =>
      openingKey.current === key &&
      !feedCache.get(key).anchorId &&
      !(userId && feedCache.get(key).restoredWindow) &&
      canOpenAtTop?.() === true,
    [canOpenAtTop, userId]
  );

  // Re-read from the module cache every render: patch() always stores a
  // fresh object identity, so useMemo below recomputes exactly when the
  // cache changed. setTick only schedules the re-render.
  const entry = feedCache.get(cacheKey);
  const { error, hasMore, pages, status } = entry;

  useEffect(() => {
    if (enabled) {
      return feedCache.retain(cacheKey);
    }
  }, [cacheKey, enabled]);

  // External cache writes (view-count reconciles, invalidations from other
  // tabs) must also rerender the list. Keyed writes that miss this tab are
  // skipped: a reconcile for another tab must not re-render this list
  // mid-scroll.
  useEffect(
    () =>
      feedCache.subscribe((changedKeys) => {
        if (!changedKeys || changedKeys.has(cacheKey)) {
          setTick((value) => value + 1);
        }
      }),
    [cacheKey]
  );

  // Load new rows above the retained feed; native anchoring preserves the reader.
  // Only the foreground tab probes, with a cheap head-id check on chronological feeds.
  const pollerRef = useRef<{ stop: () => void } | null>(null);
  const probeKey = useRef<string | null>(null);
  const probeCancel = useRef<(() => void) | null>(null);

  const stopProbe = useCallback(() => {
    probeCancel.current?.();
    probeCancel.current = null;
    pollerRef.current?.stop();
    pollerRef.current = null;
    probeKey.current = null;
  }, []);

  const startProbe = useCallback(
    (key: string, probeImmediately = true) => {
      if (pollerRef.current && probeKey.current === key) {
        return;
      }
      stopProbe();
      let cancelled = false;
      probeCancel.current = () => {
        cancelled = true;
      };
      const probe = async () => {
        try {
          const before = feedCache.get(key);
          if (before.status !== "success" && before.status !== "error") {
            return;
          }
          const apiBase = getApiBaseUrl();
          const cookie = await authClient.getCookie();
          const options = {
            apiBase,
            cookie,
            network: request,
            refreshHead: true,
          };
          const known = new Set(
            flattenUniquePosts(feedCache.get(key).pages).map((post) => post.id)
          );
          if (known.size === 0) {
            const current = feedCache.get(key);
            const page = await fetchFeedPage(variant, null, options);
            if (
              !cancelled &&
              activeKeyRef.current === key &&
              feedCache.get(key) === current
            ) {
              if (!page.posts.length && current.cursor) {
                feedCache.patch(key, {
                  error: null,
                  fetchedAt: Date.now(),
                  stale: false,
                  status: "success",
                });
              } else {
                feedCache.applyPage(
                  key,
                  page.posts,
                  page.nextCursor,
                  {},
                  false
                );
              }
            }
            return;
          }
          // Cheap first, and only where it is sound: one row answers "did
          // anything arrive?" on a recency-ordered feed, where a post published
          // now is always the top row. The full head page - twenty
          // viewer-resolved posts plus a view-count read - is only fetched once
          // that row says something new, which for an idle screen is almost
          // never. A ranked feed skips the shortcut and pays for the page: its
          // new post is not obliged to land at the top, so "same top id" there
          // means nothing and the page has to be diffed as a whole.
          if (feedHeadIdIsChangeSignal(variant)) {
            const headId = await fetchFeedHeadId(variant, options);
            if (cancelled || !headId || known.has(headId)) {
              return;
            }
          }
          const fresh = normalizePostsData(
            await fetchFeedHead(variant, options)
          );
          if (cancelled || activeKeyRef.current !== key) {
            return;
          }
          const current = feedCache.get(key);
          if (current.status !== "success" && current.status !== "error") {
            return;
          }
          const currentKnown = new Set(
            flattenUniquePosts(current.pages).map((post) => post.id)
          );
          const unseen = isRankedFeed(variant)
            ? findUnseenRankedItems(fresh, currentKnown)
            : findUnseenItems(fresh, currentKnown);
          // The reader decides when to insert these rows, even at the top.
          if (!cancelled && unseen.length > 0) {
            bufferNewPosts(unseen);
          }
        } catch {
          // Probe failures are silent by design (web swallows them too).
        }
      };
      probeKey.current = key;
      pollerRef.current = {
        stop: subscribeFeedReads(
          userId,
          "asm",
          probe,
          request.locale,
          undefined,
          feedCache.get(key).fetchedAt
        ),
      };
      if (probeImmediately) {
        void probe();
      }
    },
    [bufferNewPosts, stopProbe, userId, variant, request]
  );

  const runFetch = useCallback(
    async (
      mode: "append" | "replace",
      headCursor: string | null,
      manual = false,
      archive = false
    ) => {
      if (inflightKeys.current.has(cacheKey)) {
        return;
      }
      inflightKeys.current.add(cacheKey);
      const before = feedCache.get(cacheKey);
      const openingStatus = feedFetchStatus(
        mode,
        before.pages.length > 0,
        manual
      );
      feedCache.patch(cacheKey, {
        error: null,
        status: openingStatus,
      });
      try {
        const apiBase = getApiBaseUrl();
        const cookie = await authClient.getCookie();
        const options = {
          apiBase,
          cookie,
          network:
            mode === "replace" &&
            !manual &&
            activeKeyRef.current !== cacheKey &&
            !before.pages.length
              ? { ...request, prefetch: true }
              : request,
          refreshHead:
            manual ||
            (mode === "replace" && openingAtTop(cacheKey)) ||
            (mode === "replace" &&
              (before.stale || feedHeadExpired(before.fetchedAt, Date.now()))),
          archive,
        };
        let expired = false;
        const page = await fetchFeedPage(variant, headCursor, options).catch(
          async (cursorError: unknown) => {
            if (
              headCursor &&
              cursorError instanceof FeedApiError &&
              cursorError.status === 410
            ) {
              expired = true;
              return await fetchFeedPage(variant, null, options);
            }
            throw cursorError;
          }
        );
        const current = feedCache.get(cacheKey);
        if (
          mode === "append" &&
          !expired &&
          activeKeyRef.current === cacheKey
        ) {
          const arrived = new Set(page.posts.map((post) => post.id));
          setNewItems((pending) =>
            pending.filter((post) => !arrived.has(post.id))
          );
        }
        const retainWindow =
          (mode === "replace" || (expired && !archive)) &&
          !manual &&
          Boolean(current.pageCursors?.length) &&
          current.pages.some((rows) => rows.length > 0);
        if (retainWindow) {
          const head = normalizePostsData(page.posts);
          let updatedPages: FeedPost[][];
          if (!expired && openingAtTop(cacheKey)) {
            updatedPages = reconcileFeedHead(current.pages, head);
          } else {
            const staged = stageFeedHead(current.pages, head);
            if (activeKeyRef.current === cacheKey) {
              bufferNewPosts(staged.unseen);
            }
            updatedPages = staged.pages;
          }
          feedCache.patch(cacheKey, {
            error: null,
            fetchedAt: Date.now(),
            pages: updatedPages,
            ...(expired
              ? {
                  cursor: page.nextCursor,
                  pageCursors: [
                    ...(current.pageCursors?.slice(0, -1) ?? []),
                    page.nextCursor,
                  ],
                  hasMore: Boolean(page.nextCursor),
                }
              : {}),
            stale: false,
            status: "success",
          });
        } else {
          feedCache.applyPage(
            cacheKey,
            page.posts,
            page.nextCursor,
            { dismissedIds: undefined },
            mode === "append" && (!expired || archive),
            archive
          );
        }
        if (mode === "replace" && activeKeyRef.current !== cacheKey) {
          preparedKey.current = cacheKey;
        }
        // First paint landed: the head probe may start now (it never races
        // the first page on cold start). Only when this replace still owns
        // the active key; a stale guest fetch settling after a re-key must
        // not hijack the live probe.
        if (mode === "replace" && activeKeyRef.current === cacheKey) {
          if (!retainWindow) {
            setNewItems([]);
          }
          if (manual) {
            setIncomingIds(new Set());
          }
          startProbe(cacheKey, false);
        }
        inflightKeys.current.delete(cacheKey);
      } catch (fetchError) {
        feedCache.patch(cacheKey, {
          error:
            fetchError instanceof Error
              ? fetchError.message
              : "Couldn't load posts.",
          status: "error",
        });
        logWarn("feed.fetch_failed", {
          reason:
            fetchError instanceof Error
              ? fetchError.message
              : String(fetchError),
          variant,
        });
        // No finally: the React Compiler rejects try/finally, so the reset
        // is written out on both paths (same reason as update-gate.ts).
        inflightKeys.current.delete(cacheKey);
        // Empty feeds that failed offline still need a foreground/network recovery path.
        if (activeKeyRef.current === cacheKey) {
          startProbe(cacheKey, false);
        }
      }
    },
    [bufferNewPosts, cacheKey, openingAtTop, startProbe, variant, request]
  );

  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- new-content rows belong to one account/feed cache key
    setNewItems([]);
    // oxlint-disable-next-line react/set-state-in-effect -- incoming thread grouping belongs to one feed/account
    setIncomingIds(new Set());
    // oxlint-disable-next-line react/set-state-in-effect -- dismissals are scoped to one account/feed
    setDismissedIds(new Set());
    removedPostsRef.current.clear();
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- these local rows belong to the cache key, not focus/enabled state
  }, [cacheKey]);

  // First page: cached entries render as-is (staleTime Infinity); missing or
  // invalidated entries fetch. refetchOnMount picks up invalidations. Tabs
  // with content already cached resume their probe; empty tabs probe once
  // their first page lands (see runFetch).
  useEffect(() => {
    if (!enabled) {
      activeKeyRef.current = null;
      stopProbe();
      return;
    }
    activeKeyRef.current = active ? cacheKey : null;
    let cancelled = false;
    const loadOnActivation = async () => {
      // Disk hydration owns the first cache fill. Starting the network first
      // meant it set loading and prevented the saved rows from ever restoring.
      await hydrateFeedCache();
      if (cancelled) {
        return;
      }
      if (active && firstActivation.current !== cacheKey) {
        firstActivation.current = cacheKey;
        openingKey.current = cacheKey;
      }
      if (active && userId && !inflightKeys.current.has(cacheKey)) {
        const head = await readScheduledHead();
        if (cancelled) {
          return;
        }
        if (head && !inflightKeys.current.has(cacheKey)) {
          const entryBefore = feedCache.get(cacheKey);
          const merged = mergeScheduledHead(
            entryBefore,
            cacheKey,
            head.data,
            head.fetchedAt,
            Date.now()
          );
          if (merged !== entryBefore) {
            if (
              !openingAtTop(cacheKey) &&
              entryBefore.pages.some((page) => page.length > 0)
            ) {
              const staged = stageFeedHead(
                entryBefore.pages,
                merged.pages[0] ?? []
              );
              bufferNewPosts(staged.unseen);
              feedCache.set(cacheKey, { ...merged, pages: staged.pages });
            } else {
              feedCache.set(cacheKey, merged);
            }
          }
        }
      }
      const current = feedCache.get(cacheKey);
      const now = Date.now();
      const headExpired = active && feedHeadExpired(current.fetchedAt, now);
      const recentlyLoaded =
        current.status === "success" &&
        current.fetchedAt <= now &&
        now - current.fetchedAt < 30_000;
      const prepared = preparedKey.current === cacheKey && recentlyLoaded;
      if (active) {
        preparedKey.current = null;
      }
      if (
        headExpired ||
        (openingAtTop(cacheKey) && !prepared) ||
        current.status === "idle" ||
        current.stale ||
        (active && current.status === "error" && !current.pages.length)
      ) {
        await runFetch("replace", null);
      } else if (active && current.pages.length > 0) {
        startProbe(cacheKey, !prepared);
      }
      if (!cancelled && active) {
        openingKey.current = null;
        setSettledKey(cacheKey);
      }
    };
    void loadOnActivation();
    const unsubscribe = active
      ? subscribeFeedForeground(() => {
          openingKey.current = null;
          void loadOnActivation();
        })
      : undefined;
    return () => {
      unsubscribe?.();
      cancelled = true;
      openingKey.current = null;
      if (activeKeyRef.current === cacheKey) {
        activeKeyRef.current = null;
      }
      stopProbe();
    };
    // Runs on mount/tab-switch/enable; runFetch is stable per cacheKey.
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- intentional mount-fill keyed by cacheKey via runFetch identity
  }, [
    active,
    bufferNewPosts,
    cacheKey,
    enabled,
    openingAtTop,
    runFetch,
    stopProbe,
    startProbe,
    userId,
  ]);

  const fetchNext = useCallback(() => {
    const current = feedCache.get(cacheKey);
    if (
      !enabled ||
      (current.status !== "success" && current.status !== "error") ||
      !current.hasMore
    ) {
      return;
    }
    if (current.pages.length === 0) {
      void runFetch("replace", null);
      return;
    }
    void runFetch(
      "append",
      current.cursor,
      false,
      current.archiveStart !== undefined
    );
  }, [cacheKey, enabled, runFetch]);

  const openArchive = useCallback(() => {
    const current = feedCache.get(cacheKey);
    if (
      active &&
      variant === "latest" &&
      source === "all" &&
      !current.hasMore &&
      current.archiveStart === undefined
    ) {
      void runFetch("append", null, false, true);
    }
  }, [active, cacheKey, runFetch, source, variant]);
  const pendingRefresh = useRef<string | null>(null);
  useEffect(() => {
    if (!active || pendingRefresh.current !== cacheKey) {
      pendingRefresh.current = null;
    } else if (
      status !== "loading-more" &&
      !inflightKeys.current.has(cacheKey)
    ) {
      pendingRefresh.current = null;
      stopProbe();
      feedCache.invalidate(cacheKey);
      void runFetch("replace", null, true);
    }
  }, [active, cacheKey, runFetch, status, stopProbe]);
  const refresh = useCallback(() => {
    if (!network.ready) {
      void network.refetch();
      return;
    }
    if (!enabled) {
      return;
    }
    if (inflightKeys.current.has(cacheKey)) {
      if (feedCache.get(cacheKey).status === "loading-more") {
        pendingRefresh.current = cacheKey;
      }
      return;
    }
    stopProbe();
    feedCache.invalidate(cacheKey);
    void runFetch("replace", null, true);
  }, [cacheKey, enabled, network, runFetch, stopProbe]);

  const revalidate = useCallback(() => {
    if (enabled) {
      void runFetch("replace", null);
    }
  }, [enabled, runFetch]);

  const clearNewItems = useCallback(() => {
    setNewItems([]);
  }, []);

  // Merges the held head into page one (deduped, cursors untouched) and marks
  // the revealed ids so the thread grouping keeps them together at the top.
  // Idempotent: a second call finds nothing held and only clears.
  const showNewPosts = useCallback(
    (ids?: ReadonlySet<string>) => {
      const batch = ids
        ? newItems.filter((post) => ids.has(post.id))
        : newItems;
      if (!batch.length) {
        return;
      }
      const current = feedCache.get(cacheKey);
      const next = prependPosts(current.pages, batch);
      const admitted = new Set(batch.map((post) => post.id));
      if (next.added) {
        feedCache.patch(cacheKey, { pages: next.pages });
        setIncomingIds((prior) => new Set([...prior, ...admitted]));
      }
      setNewItems((pending) =>
        pending.filter((post) => !admitted.has(post.id))
      );
    },
    [cacheKey, newItems]
  );

  const dismissPost = useCallback(
    (postId: string) => {
      const entryNow = feedCache.get(cacheKey);
      const removed = flattenUniquePosts(entryNow.pages).find(
        (post) => post.id === postId
      );
      if (removed) {
        removedPostsRef.current.set(postId, removed);
      }
      setDismissedIds((current) => {
        if (current.has(postId)) {
          return current;
        }
        return new Set([...current, postId]);
      });
    },
    [cacheKey]
  );

  const undoDismiss = useCallback((postId: string) => {
    removedPostsRef.current.delete(postId);
    setDismissedIds((current) => {
      if (!current.has(postId)) {
        return current;
      }
      const next = new Set(current);
      next.delete(postId);
      return next;
    });
  }, []);

  const offline = useConnectivity((state) => state.offline);
  const tail = offline ? entry.offlineTail : undefined;
  const posts = useMemo(() => {
    const flat = filterFeedPosts(
      flattenUniquePosts(tail ? [...pages, tail] : pages),
      {
        dismissedIds,
      }
    ).filter(visible);
    // Latest is chronological client-side; ranked variants keep server order.
    return variant === "latest" ? sortPostsNewest(flat) : flat;
  }, [dismissedIds, pages, variant, visible, tail]);

  return {
    cacheKey,
    clearNewItems,
    dismissPost,
    error: network.ready ? error : (network.error ?? null),
    fetchNext,
    opening: settledKey !== cacheKey,
    openArchive: entry.archiveStart === undefined ? openArchive : null,
    hasMore,
    sparseTail: hasMore && pages.at(-1)?.length === 0,
    incomingIds,
    newItems: useMemo(() => newItems.filter(visible), [newItems, visible]),
    respectInterests,
    posts,
    refresh,
    revalidate,
    showNewPosts,
    status: !network.ready && network.error ? "error" : status,
    undoDismiss,
  };
}
