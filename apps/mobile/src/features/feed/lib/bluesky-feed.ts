import type { ExternalPost } from "@asm/protocols/contracts";
import {
  abortable,
  canRetryRead,
  feedHeadFreshMs,
  FeedReadError,
  readDiscoveryPage,
  readDiscoveryWindow,
  initialDiscoveryPosition,
  readProgressiveDiscovery,
} from "@asm/protocols/discovery";
import type {
  DiscoveryMode,
  DiscoveryPage,
  DiscoveryPosition,
  FeedSourceStatus,
} from "@asm/protocols/discovery";

import { mobileMark } from "@/lib/lifecycle/mobile-performance";

import { beginExternalRead } from "./external-action-order";
import { insertionOrder } from "./feed-types";
import { externalLeadTime, heldWithFreshLead } from "./home-pull";

// Start times keep a delayed response from crossing a later block cutoff.
export const receivedAt = new WeakMap<ExternalPost, number>();
// A resume cursor belongs to a particular page boundary, never to a
// truncated slice. Object identity also scopes it to this read and viewer.
export interface HomeContinuation {
  cursor: string | null;
  nextPosition?: DiscoveryPosition | null;
}
export const continuationAfter = new WeakMap<ExternalPost, HomeContinuation>();

export interface BlueskyReadContext {
  openWithLatest?: boolean;
  warmScope?: string;
  maximumLevel?: 1 | 2;
  timeoutMs?: number;
  scope?: string;
  content?: "all" | "video";
  locale?: string;
  profile?: string;
  surface?: "home" | "explore";
  mixed?: boolean;
  mastodonOnly?: boolean;
}

interface DiscoveryState {
  newItems: ExternalPost[];
  error: string | null;
  loadingMore: boolean;
  refreshing: boolean;
  pages: (DiscoveryPage & { nextPosition?: DiscoveryPosition | null })[];
  status: "loading" | "success" | "error";
  sourceStatus?: FeedSourceStatus;
}

function nextReadRetryAt(failure: unknown) {
  return (
    Date.now() +
    Math.max(failure instanceof FeedReadError ? failure.retryAfter : 0, 30_000)
  );
}

export function createBlueskyFeed(
  apiBase: string,
  mode: DiscoveryMode,
  baseFetch: (url: string, init: RequestInit) => Promise<Response> = fetch,
  following = false,
  context: BlueskyReadContext = {}
) {
  const {
    openWithLatest,
    timeoutMs = context.mixed ? 10_000 : 30_000,
    ...readContext
  } = context;
  const freshHome =
    openWithLatest &&
    mode === "personalized" &&
    context.mixed &&
    !following &&
    !context.mastodonOnly &&
    context.surface === "home";
  let state: DiscoveryState = {
    error: null,
    loadingMore: false,
    newItems: [],
    pages: [],
    refreshing: false,
    status: "loading",
  };
  let controller: AbortController | null = null;
  let headController: AbortController | null = null;
  let generation = 0;
  let retryable = false;
  let retryAt = 0;
  let headRetryAt = 0;
  let headLoadedAt = 0;
  let showingPreview = false;
  let canReplacePreview: (() => boolean) | undefined;
  let followRevision: number | undefined;
  let pendingFollowRefresh = false;
  let failedRead: {
    cursor: string | null;
    replace: boolean;
    position?: DiscoveryPosition;
  } | null = null;
  const listeners = new Set<() => void>();
  const update = (patch: Partial<DiscoveryState>) => {
    state = { ...state, ...patch };
    for (const listener of listeners) {
      listener();
    }
  };
  async function load(
    cursor: string | null,
    replace: boolean,
    position = initialDiscoveryPosition,
    manual = false
  ) {
    if (controller) {
      return;
    }
    const noteRead = beginExternalRead();
    const startedAt = Date.now();
    const current = new AbortController();
    const requestGeneration = generation;
    let timedOut = false;
    let retryCursor = cursor;
    let retryReplace = replace;
    let retryPosition = position;
    const timer = setTimeout(() => {
      timedOut = true;
      current.abort();
    }, timeoutMs);
    controller = current;
    update({
      error: null,
      loadingMore: !replace,
      refreshing: manual && state.pages.length > 0,
      status: state.pages.length === 0 ? "loading" : state.status,
    });
    let latestController: AbortController | undefined;
    try {
      const options = {
        ...readContext,
        federated: readContext.mixed,
        baseUrl: apiBase,
        cursor,
        fetch: baseFetch,
        following,
        mode,
        signal: current.signal,
      };
      latestController =
        freshHome &&
        !manual &&
        !cursor &&
        replace &&
        !headLoadedAt &&
        !pendingFollowRefresh
          ? new AbortController()
          : undefined;
      const latest = latestController
        ? readDiscoveryPage({
            ...options,
            mode: "latest",
            refresh: true,
            signal: latestController.signal,
          }).catch(() => null)
        : undefined;
      let expired = false;
      // Initial pages can be empty after server-side filtering and still have
      // a continuation. Advance those too: an empty list cannot be scrolled
      // to trigger onEndReached and would otherwise never load the next page.
      const knownIds = replace
        ? []
        : state.pages.flatMap((entry) => entry.items.map((item) => item.id));
      const read = (async (): Promise<DiscoveryState["pages"][number]> => {
        try {
          if (
            context.maximumLevel &&
            !following &&
            !context.mastodonOnly &&
            mode !== "latest"
          ) {
            return await readProgressiveDiscovery(
              options,
              { ...position, cursor },
              new Set(knownIds),
              undefined,
              context.maximumLevel
            );
          }
          return await readDiscoveryWindow(options, new Set(knownIds));
        } catch (error) {
          if (
            cursor &&
            error instanceof FeedReadError &&
            error.status === 410
          ) {
            expired = true;
            return await readDiscoveryWindow(
              { ...options, cursor: null },
              new Set()
            );
          }
          throw error;
        }
      })();
      let page = await abortable(read, current.signal);
      // Give an in-flight freshness check a short grace period. It owns
      // neither the ranked continuation nor a second visible publication.
      if (
        latestController &&
        latest &&
        !page.sourceStatus &&
        page.items.length &&
        !current.signal.aborted
      ) {
        const freshness = latestController;
        const grace = setTimeout(() => freshness.abort(), 120);
        try {
          const recent = await abortable(
            abortable(latest, freshness.signal).catch(() => null),
            current.signal
          );
          mobileMark("home.freshness", {
            elapsed: Date.now() - startedAt,
            available: Boolean(recent && !recent.sourceStatus),
            timedOut: freshness.signal.aborted,
          });
          if (recent && !recent.sourceStatus) {
            const known = new Set(page.items.map((item) => item.id));
            const [ranked] = page.items;
            const first = ranked ? externalLeadTime(ranked) : Number.NaN;
            const now = Date.now();
            const candidates = recent.items.filter((item) => {
              const time = externalLeadTime(item);
              if (
                known.has(item.id) ||
                !(time <= now) ||
                (Number.isFinite(first) && time <= first)
              ) {
                return false;
              }
              known.add(item.id);
              return true;
            });
            const lead = insertionOrder(
              candidates,
              (a, b) => externalLeadTime(b) - externalLeadTime(a)
            ).slice(0, 3);
            mobileMark("home.freshness.mix", { added: lead.length });
            if (lead.length) {
              page = { ...page, items: [...lead, ...page.items] };
            }
          }
        } finally {
          clearTimeout(grace);
        }
      }
      if (generation !== requestGeneration || current.signal.aborted) {
        return;
      }
      // A bounded window that still has no new rows must wait for an explicit
      // retry. Auto-paging it again can loop forever on repeated cursors.
      if (
        !page.sourceStatus &&
        page.items.length === 0 &&
        (page.cursor || page.nextPosition)
      ) {
        retryPosition = page.nextPosition ?? position;
        retryCursor = page.nextPosition
          ? page.nextPosition.cursor
          : page.cursor;
        retryReplace = replace || expired;
        throw new FeedReadError(502);
      }
      failedRead = null;
      retryable = false;
      // A deferred response is not an authoritative replacement. Keep the
      // last usable cursor and any visible posts through the cooldown.
      if (
        page.sourceStatus &&
        state.pages.some((entry) => entry.items.length) &&
        (replace || !page.items.length)
      ) {
        update({ sourceStatus: page.sourceStatus, status: "success" });
        return;
      }
      if (replace && !page.sourceStatus) {
        headLoadedAt = Date.now();
        headRetryAt = 0;
      }
      // A recovered cursor may overlap the pending head. Accepting the pill
      // must never insert those IDs a second time.
      for (const item of page.items) {
        noteRead(item);
        receivedAt.set(item, startedAt);
      }
      const last = page.items.at(-1);
      if (last && !page.sourceStatus && (page.cursor || page.nextPosition)) {
        continuationAfter.set(last, {
          cursor: page.cursor,
          nextPosition: page.nextPosition,
        });
      }
      // A slow first read may finish after saved rows have become readable.
      // Keep that window and adopt the live cursor without moving the reader.
      if (
        replace &&
        showingPreview &&
        !manual &&
        !pendingFollowRefresh &&
        !canReplacePreview?.()
      ) {
        const [preview] = state.pages;
        if (preview) {
          const known = new Set(preview.items.map((item) => item.id));
          const fresh = new Map(page.items.map((item) => [item.id, item]));
          const tail = preview.items.at(-1);
          const continuation = tail && continuationAfter.get(tail);
          const items = preview.items.map((item) => fresh.get(item.id) ?? item);
          const restoredTail = items.at(-1);
          if (restoredTail && continuation) {
            continuationAfter.set(restoredTail, continuation);
          }
          showingPreview = false;
          canReplacePreview = undefined;
          update({
            newItems: page.items.filter((item) => !known.has(item.id)),
            pages: [{ ...page, ...continuation, items }],
            sourceStatus: page.sourceStatus,
            status: "success",
          });
          return;
        }
      }
      showingPreview = false;
      canReplacePreview = undefined;
      // A head accepted while the tail was in flight wins any overlap.
      if (!replace && !expired && state.pages.length) {
        const currentIds = new Set(
          state.pages.flatMap((entry) => entry.items.map((item) => item.id))
        );
        page = {
          ...page,
          items: page.items.filter((item) => !currentIds.has(item.id)),
        };
      }
      const admitted = new Set(page.items.map((item) => item.id));
      update({
        newItems:
          replace || expired
            ? []
            : state.newItems.filter((item) => !admitted.has(item.id)),
        pages:
          replace || expired
            ? [page]
            : [
                ...state.pages,
                page.sourceStatus && !page.cursor ? { ...page, cursor } : page,
              ],
        sourceStatus: page.sourceStatus,
        status: "success",
      });
    } catch (error) {
      if (
        generation === requestGeneration &&
        (!current.signal.aborted || timedOut)
      ) {
        const failure = timedOut ? new FeedReadError(408) : error;
        failedRead = {
          cursor: retryCursor,
          replace: retryReplace,
          position: retryPosition,
        };
        retryable = canRetryRead(failure);
        retryAt = nextReadRetryAt(failure);
        update({
          error: "Bluesky is temporarily unavailable. Try again shortly.",
          status: "error",
        });
      }
    } finally {
      latestController?.abort();
      clearTimeout(timer);
      if (controller === current) {
        controller = null;
        if (replace) {
          pendingFollowRefresh = false;
        }
        if (state.loadingMore || state.refreshing) {
          update({ loadingMore: false, refreshing: false });
        }
      }
    }
  }
  const cancel = () => {
    generation += 1;
    controller?.abort();
    controller = null;
    headController?.abort();
    headController = null;
  };
  const probe = async (revalidateHead = false) => {
    if (
      headController ||
      controller ||
      headRetryAt > Date.now() ||
      (failedRead?.replace && (!retryable || retryAt > Date.now())) ||
      (state.sourceStatus?.retryAt ?? 0) > Date.now()
    ) {
      return;
    }
    // An empty timeline cannot expose the new-post pill. Admit the first
    // recovered window immediately, using the original feed mode.
    if (showingPreview || !state.pages.some((entry) => entry.items.length)) {
      return load(null, true);
    }
    const tail = state.pages.at(-1);
    const recoverContinuation = Boolean(tail?.sourceStatus && !tail.cursor);
    const noteRead = beginExternalRead();
    const startedAt = Date.now();
    const current = new AbortController();
    headController = current;
    const timer = setTimeout(() => {
      if (headController === current) {
        headRetryAt = Date.now() + 30_000;
        current.abort();
      }
    }, timeoutMs);
    try {
      const page = await readDiscoveryPage({
        ...readContext,
        federated: readContext.mixed,
        baseUrl: apiBase,
        cursor: null,
        fetch: baseFetch,
        following,
        // A restored continuation must use the feed's mode, not the latest-post probe.
        mode:
          !revalidateHead &&
          !recoverContinuation &&
          !following &&
          mode === "personalized"
            ? "latest"
            : mode,
        refresh: true,
        signal: current.signal,
      });
      if (current.signal.aborted) {
        return;
      }
      const known = new Set(
        state.pages.flatMap((entry) => entry.items.map((item) => item.id))
      );
      for (const item of page.items) {
        noteRead(item);
        receivedAt.set(item, startedAt);
      }
      const fresh = page.items.filter((item) => !known.has(item.id));
      const patch: Partial<DiscoveryState> = {
        sourceStatus: page.sourceStatus,
      };
      if (recoverContinuation && !page.sourceStatus) {
        const currentTail = state.pages.at(-1);
        if (!currentTail?.sourceStatus || currentTail.cursor) {
          return;
        }
        patch.pages = [
          ...state.pages.slice(0, -1),
          { ...currentTail, cursor: page.cursor, sourceStatus: undefined },
        ];
        headLoadedAt = Date.now();
      }
      if (revalidateHead && !page.sourceStatus) {
        headLoadedAt = Date.now();
        headRetryAt = 0;
        if (failedRead?.replace) {
          failedRead = null;
          retryable = false;
          patch.error = null;
          patch.status = "success";
        }
      }
      // A foreground check may repair the continuation, but changing the first
      // page while returning from a post would move the reader's anchor.
      const pending = new Set(state.newItems.map((post) => post.id));
      const unseen = fresh.filter((item) => {
        if (pending.has(item.id)) {
          return false;
        }
        pending.add(item.id);
        return true;
      });
      if (unseen.length) {
        const queue = [...unseen, ...state.newItems].slice(0, 100);
        patch.newItems = freshHome
          ? heldWithFreshLead(queue, Date.now())
          : queue;
      }
      update(patch);
    } catch (error) {
      // A background failure retains both the visible content and continuation cursor.
      if (revalidateHead && !current.signal.aborted) {
        headRetryAt = canRetryRead(error) ? nextReadRetryAt(error) : Infinity;
      }
    } finally {
      clearTimeout(timer);
      if (headController === current) {
        headController = null;
      }
    }
  };
  const recover = () => {
    if (!failedRead || !retryable || Date.now() < retryAt) {
      return Promise.resolve();
    }
    return failedRead.replace && state.pages.length > 0
      ? probe(true)
      : load(failedRead.cursor, failedRead.replace, failedRead.position);
  };
  return {
    showPreview: (posts: ExternalPost[], untouched?: () => boolean) => {
      if (
        !posts.length ||
        state.pages.some((page) => page.items.length) ||
        (state.status === "success" && !state.sourceStatus)
      ) {
        return;
      }
      showingPreview = true;
      canReplacePreview = untouched;
      update({ pages: [{ items: posts, cursor: null, partial: true }] });
    },
    acceptNew: (ids?: ReadonlySet<string>) => {
      const [first, ...rest] = state.pages;
      const batch = ids
        ? state.newItems.filter((post) => ids.has(post.id))
        : state.newItems;
      if (first && batch.length) {
        update({
          newItems: ids
            ? state.newItems.filter((post) => !ids.has(post.id))
            : [],
          pages: [{ ...first, items: [...batch, ...first.items] }, ...rest],
        });
      }
    },
    activate: (revision = followRevision) => {
      // A previously applied follow change must not replace the window every
      // time Android resumes the activity or the reader switches tabs.
      const followsChanged =
        followRevision !== undefined && revision !== followRevision;
      followRevision = revision;
      if (followsChanged) {
        cancel();
        pendingFollowRefresh = true;
      }
      if (pendingFollowRefresh && !controller) {
        void load(null, true);
        return;
      }
      if (controller || (state.sourceStatus?.retryAt ?? 0) > Date.now()) {
        return;
      }
      if (failedRead) {
        void recover();
      } else if (showingPreview || state.pages.length === 0) {
        void load(null, true);
      } else if (
        headLoadedAt > 0 &&
        Date.now() - headLoadedAt >= feedHeadFreshMs
      ) {
        void probe(true);
      }
    },
    dispose: () => {
      cancel();
      pendingFollowRefresh = false;
      followRevision = undefined;
      canReplacePreview = undefined;
      showingPreview = false;
      failedRead = null;
      retryable = false;
      headRetryAt = 0;
      update({
        error: null,
        loadingMore: false,
        newItems: [],
        pages: [],
        sourceStatus: undefined,
        status: "loading",
      });
    },
    fetchNext: () => {
      const tail = state.pages.at(-1);
      if (
        (tail?.cursor || tail?.nextPosition) &&
        !state.error &&
        !state.sourceStatus
      ) {
        return load(
          tail.nextPosition ? tail.nextPosition.cursor : tail.cursor,
          false,
          tail.nextPosition ?? undefined
        );
      }
      return Promise.resolve();
    },
    // Keep loaded pages during short detours. Activation refreshes an expired head.
    pause: () => {
      canReplacePreview = undefined;
      cancel();
      update({ loadingMore: false, refreshing: false });
    },
    headLoadedAt: () => headLoadedAt,
    probe,
    recover,
    refresh: () => {
      cancel();
      return load(null, true, initialDiscoveryPosition, true);
    },
    // A manual retry of whatever read failed, ignoring the background backoff:
    // a failed later page re-reads its cursor and keeps the loaded pages.
    retry: () => {
      if (failedRead) {
        return load(failedRead.cursor, failedRead.replace, failedRead.position);
      }
      return load(null, true);
    },
    snapshot: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
