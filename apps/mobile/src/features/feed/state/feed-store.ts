import { feedHeadFreshMs } from "@asm/protocols/discovery";

import { pageLimit } from "@/lib/offline/preferences";

import { cacheablePost } from "../lib/cacheable-post";
import type { FeedFilter, FeedPost } from "../lib/feed-types";
import { filterFeedPosts, normalizePostsData } from "../lib/feed-types";
// Per-tab feed page cache, mirroring web's React Query feed behavior
// (feed-cache.ts) without the dependency: entries live 30 minutes
// (FEED_CACHE_RETENTION_MS, survives a detail detour), never go stale on
// their own (web staleTime: Infinity - only explicit invalidation refetches),
// and refresh-on-mount picks up invalidations. Pure and unit-testable.
import { homeWindowAge, homeWindowStart } from "../lib/home-window";

// Matches web FEED_CACHE_RETENTION_MS (feed gcTime).
export const FEED_CACHE_RETENTION_MS = 30 * 60 * 1000;

// Pagination never resets the age of the head. All tabs, including Following,
// need to revalidate after a long absence or a backwards device clock change.
export function feedHeadExpired(fetchedAt: number, now: number) {
  return (
    fetchedAt > 0 && (now < fetchedAt || now - fetchedAt >= feedHeadFreshMs)
  );
}

export interface TabFeed {
  anchorId?: string;
  windowStartedAt?: number;
  restoredWindow?: boolean;
  offlineTail?: FeedPost[];
  archiveStart?: number;
  cursor: string | null;
  error: string | null;
  fetchedAt: number;
  hasMore: boolean;
  pages: FeedPost[][];
  pageCursors?: (string | null)[];
  stale: boolean;
  status:
    | "error"
    | "idle"
    | "loading"
    | "loading-more"
    | "refreshing"
    | "success";
}

export function feedFetchStatus(
  mode: "append" | "replace",
  hasPages: boolean,
  manual: boolean
): TabFeed["status"] {
  if (mode === "append") {
    return "loading-more";
  }
  if (!hasPages) {
    return "loading";
  }
  return manual ? "refreshing" : "success";
}

function emptyFeed(): TabFeed {
  return {
    cursor: null,
    error: null,
    fetchedAt: 0,
    hasMore: true,
    pages: [],
    stale: true,
    status: "idle",
  };
}

// Flattens pages into a unique post list, like web flattenUniquePosts: rank
// shifts between refetches can land the same post on two pages.
export function flattenUniquePosts(pages: FeedPost[][]): FeedPost[] {
  const list = pages.flat().filter(Boolean);
  return [...new Map(list.map((post) => [post.id, post])).values()];
}

// Silent revalidation keeps the reader's older pages and pagination cursor.
export function stageFeedHead(pages: FeedPost[][], head: FeedPost[]) {
  const fresh = new Map(head.map((post) => [post.id, post]));
  const known = new Set(pages.flat().map((post) => post.id));
  const retained = pages.map((page) =>
    page.map((post) => fresh.get(post.id) ?? post)
  );
  const unseen = [...fresh.values()].filter((post) => !known.has(post.id));
  return { pages: retained, unseen };
}

// Only a cold preview can combine the two before the list is mounted.
export function reconcileFeedHead(
  pages: FeedPost[][],
  head: FeedPost[]
): FeedPost[][] {
  // Even a known post can move to the front of the live ranking. Keep the
  // remaining cached tail at its existing page boundaries and retain cursors.
  const live = new Map(head.map((post) => [post.id, post]));
  const rest = pages.map((page) => page.filter((post) => !live.has(post.id)));
  return [[...live.values(), ...(rest[0] ?? [])], ...rest.slice(1)];
}

// A published post belongs at the head of the Latest tab, and the reader should
// land on it rather than wherever they last left that feed. The request is a
// one-shot module signal (not state) because it is a command aimed at whichever
// list is showing, not something a component renders from: only the tab that
// was actually asked for consumes it, so switching to Latest for any other
// reason is untouched.
let pendingFeedTop: string | null = null;
let _topRequestVersion = 0;
const topRequestListeners = new Set<() => void>();

// Asks the named feed to scroll to the top the next time it is shown.
export function requestFeedTop(variant: string): void {
  pendingFeedTop = variant;
  _topRequestVersion += 1;
  for (const listener of topRequestListeners) {
    listener();
  }
}

// Subscribing is what makes the request work when the feed is ALREADY the one
// being shown: a tab switch alone would not re-run the list's effect, so
// publishing from the composer on top of Latest would insert the post without
// ever scrolling to it, and the request would linger to hijack a later visit.
export function subscribeFeedTopRequests(listener: () => void): () => void {
  topRequestListeners.add(listener);
  return () => {
    topRequestListeners.delete(listener);
  };
}

// Claims a pending scroll-to-top for `variant`. Returns true at most once per
// request, so the list that acts on it does not fight a later remount.
export function consumeFeedTop(variant: string): boolean {
  if (pendingFeedTop !== variant) {
    return false;
  }
  pendingFeedTop = null;
  return true;
}

// Drops any pending request, so a stale one cannot hijack a later visit.
export function clearFeedTopRequest(): void {
  pendingFeedTop = null;
}

// Prepends probed posts to page one only (cursors untouched), deduped by id.
// No-op when there is nothing new or no cache entry, like web
// prependPostsToFeedCache.
export function prependPosts(
  pages: FeedPost[][],
  fresh: FeedPost[]
): { added: boolean; pages: FeedPost[][] } {
  if (fresh.length === 0 || pages.length === 0) {
    return { added: false, pages };
  }
  const known = new Set(pages.flat().map((post) => post.id));
  const unseen = fresh.filter((post) => {
    if (!post || known.has(post.id)) {
      return false;
    }
    known.add(post.id);
    return true;
  });
  if (unseen.length === 0) {
    return { added: false, pages };
  }
  const [first, ...rest] = pages;
  return { added: true, pages: [[...unseen, ...(first ?? [])], ...rest] };
}

// Listener sets let lists skip writes that do not touch their tab: a
// view-count reconcile otherwise re-renders every mounted list mid-scroll.
// A null set means "everything changed" (patch/invalidate paths).
export type FeedCacheChangeKeys = ReadonlySet<string> | null;

export class FeedCache {
  private readonly suspendedAuthors = new Set<string>();
  private blockedAuthors = new Set<string>();
  private listeners = new Set<(changedKeys?: FeedCacheChangeKeys) => void>();
  private now: () => number;
  private tabs = new Map<string, TabFeed>();
  private residentAt = new Map<string, number>();
  private readers = new Map<string, Set<symbol>>();

  constructor(now: () => number = Date.now) {
    this.now = now;
  }

  // Subscribe to cache writes (view-count reconciles included).
  subscribe(listener: (changedKeys?: FeedCacheChangeKeys) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(changedKeys: FeedCacheChangeKeys = null): void {
    for (const listener of this.listeners) {
      listener(changedKeys);
    }
  }

  private prune(): void {
    for (const key of this.tabs.keys()) {
      if (
        !this.readers.has(key) &&
        this.now() - (this.residentAt.get(key) ?? 0) > FEED_CACHE_RETENTION_MS
      ) {
        this.tabs.delete(key);
        this.residentAt.delete(key);
      }
    }
  }

  get(key: string): TabFeed {
    this.prune();
    return this.tabs.get(key) ?? emptyFeed();
  }

  // Mounted feeds own their rows; retention begins after the last reader leaves.
  retain(key: string): () => void {
    const reader = Symbol(key);
    const readers = this.readers.get(key) ?? new Set<symbol>();
    readers.add(reader);
    this.readers.set(key, readers);
    return () => {
      if (!readers.delete(reader) || readers.size > 0) {
        return;
      }
      this.readers.delete(key);
      if (this.tabs.has(key)) {
        this.residentAt.set(key, this.now());
      }
    };
  }

  // Live keys for snapshotting. Prunes first so expired tabs never persist.
  keys(): string[] {
    this.prune();
    return [...this.tabs.keys()];
  }

  rememberAnchor(key: string, anchorId: string | undefined): void {
    const current = this.tabs.get(key);
    if (!current || current.anchorId === anchorId) {
      return;
    }
    // Scrolling changes persistence metadata only. Do not wake every row subscriber.
    this.tabs.set(key, { ...current, anchorId });
    scheduleFeedPersist();
  }

  private visible(feed: TabFeed): TabFeed {
    if (!this.blockedAuthors.size && !this.suspendedAuthors.size) {
      return feed;
    }
    const excluded = (id: string) =>
      this.blockedAuthors.has(id) || this.suspendedAuthors.has(id);
    let changed = false;
    const filterPage = (page: FeedPost[]) => {
      const filtered = page.filter(
        (post) =>
          !excluded(post.userId) &&
          !(post.parentPost && excluded(post.parentPost.userId)) &&
          !(
            post.externalParent &&
            excluded(post.externalParent.uri.split("/")[2])
          )
      );
      if (filtered.length === page.length) {
        return page;
      }
      changed = true;
      return filtered;
    };
    const pages = feed.pages.map(filterPage);
    const offlineTail = feed.offlineTail
      ? filterPage(feed.offlineTail)
      : undefined;
    return changed
      ? { ...feed, pages, offlineTail, anchorId: undefined }
      : feed;
  }

  setAuthorBlocked(id: string, active: boolean) {
    this.setAuthorExclusion(this.blockedAuthors, id, active);
  }
  setAuthorSuspended(id: string, active: boolean) {
    this.setAuthorExclusion(this.suspendedAuthors, id, active);
  }
  private setAuthorExclusion(
    exclusions: Set<string>,
    id: string,
    active: boolean
  ) {
    if (active) {
      exclusions.add(id);
    } else {
      exclusions.delete(id);
    }
    const changed = new Set<string>();
    for (const [key, feed] of this.tabs) {
      const visible = this.visible(feed);
      if (visible !== feed || !active) {
        this.tabs.set(key, { ...visible, stale: true });
        changed.add(key);
      }
    }
    if (changed.size) {
      this.notify(changed);
      scheduleFeedPersist();
    }
  }
  set(key: string, feed: TabFeed): void {
    this.tabs.set(key, this.visible(feed));
    this.residentAt.set(key, this.now());
    this.notify(new Set([key]));
  }

  patch(key: string, partial: Partial<TabFeed>): TabFeed {
    const current = this.get(key);
    const next = this.visible({
      ...current,
      ...partial,
      fetchedAt: partial.fetchedAt ?? current.fetchedAt,
    });
    this.tabs.set(key, next);
    this.residentAt.set(key, this.now());
    this.notify(new Set([key]));
    try {
      scheduleFeedPersist();
    } catch {
      // Persistence is best-effort.
    }
    return next;
  }

  // Applies normalized page data (filter shared with the list render).
  applyPage(
    key: string,
    posts: FeedPost[],
    nextCursor: string | null,
    filter: FeedFilter,
    append: boolean,
    archive = false
  ): TabFeed {
    const current = this.get(key);
    const cursor =
      append &&
      nextCursor &&
      (current.cursor === nextCursor ||
        current.pageCursors?.includes(nextCursor))
        ? null
        : nextCursor;
    const clean = filterFeedPosts(normalizePostsData(posts), filter);
    const loaded = append
      ? new Set(current.pages.flat().map((post) => post.id))
      : null;
    const pages = loaded
      ? [...current.pages, clean.filter((post) => !loaded.has(post.id))]
      : [clean];
    const pageCursors = append
      ? [...(current.pageCursors ?? current.pages.map(() => null)), cursor]
      : [cursor];
    return this.patch(key, {
      anchorId: append ? current.anchorId : undefined,
      windowStartedAt: append ? current.windowStartedAt : undefined,
      restoredWindow: append && current.restoredWindow,
      offlineTail: undefined,
      archiveStart: archive
        ? (current.archiveStart ?? current.pages.length)
        : undefined,
      cursor,
      error: null,
      fetchedAt: append ? current.fetchedAt : this.now(),
      hasMore: cursor !== null,
      pageCursors,
      pages,
      stale: false,
      status: "success",
    });
  }

  // Puts a just-published post at the head of a tab so it is on screen the
  // moment the reader lands there, instead of after a refetch round-trip.
  //
  // Two cases, because the tab may never have been opened: a tab that already
  // has pages gets the post prepended to page one with the cursor untouched
  // (the same shape the new-content pill uses), and a tab with nothing cached
  // gets a one-page entry marked stale, so it renders the post at once and then
  // refetches the real first page when it mounts.
  showPublishedPost(key: string, post: FeedPost): void {
    const current = this.get(key);
    if (current.pages.length === 0) {
      this.patch(key, {
        cursor: null,
        error: null,
        hasMore: false,
        pages: [[post]],
        stale: true,
        status: "success",
      });
      return;
    }
    const { added, pages } = prependPosts(current.pages, [post]);
    if (added) {
      this.patch(key, { pages });
    }
  }

  // Patches one post everywhere it is cached (view-count reconcile).
  updatePostEverywhere(postId: string, partial: Partial<FeedPost>): void {
    this.updatePostsEverywhere(new Map([[postId, partial]]));
  }

  // Reconcile a server batch in one pass and publish once. Unchanged rows and
  // pages keep their identity, including repeated view counts from the server.
  updatePostsEverywhere(updates: ReadonlyMap<string, Partial<FeedPost>>): void {
    const changedKeys = new Set<string>();
    for (const [key, feed] of this.tabs) {
      let tabChanged = false;
      const pages = feed.pages.map((page) => {
        let pageChanged = false;
        const nextPage = page.map((post) => {
          const partial = updates.get(post.id);
          if (
            !partial ||
            Object.entries(partial).every(
              ([field, value]) => post[field as keyof FeedPost] === value
            )
          ) {
            return post;
          }
          pageChanged = true;
          tabChanged = true;
          return { ...post, ...partial };
        });
        return pageChanged ? nextPage : page;
      });
      if (tabChanged) {
        changedKeys.add(key);
        this.tabs.set(key, { ...feed, pages });
      }
    }
    if (changedKeys.size > 0) {
      this.notify(changedKeys);
    }
  }

  // Marks every tab stale so remounts refetch (publish/moderation paths).
  invalidateAll(): void {
    for (const [key, feed] of this.tabs) {
      this.tabs.set(key, { ...feed, offlineTail: undefined, stale: true });
    }
    this.notify();
  }

  invalidate(key: string): void {
    const feed = this.tabs.get(key);
    if (feed) {
      this.tabs.set(key, { ...feed, stale: true });
      this.notify(new Set([key]));
    }
  }

  clear(): void {
    this.blockedAuthors.clear();
    this.suspendedAuthors.clear();
    this.tabs.clear();
    this.residentAt.clear();
  }
}

// Process-wide feed cache used by the hooks.
export const feedCache = new FeedCache();

// Persist completed pages even during refresh, pagination or a network failure.
// Only the data and its freshness survive; transient loading/error UI does not.
export type FeedPersistEntry = Pick<
  TabFeed,
  | "cursor"
  | "fetchedAt"
  | "hasMore"
  | "pages"
  | "pageCursors"
  | "windowStartedAt"
> &
  Partial<Pick<TabFeed, "stale" | "anchorId" | "offlineTail">>;
// Disk previews survive a normal next-day launch; their original age still
// forces background refresh. In-memory unused tabs retain the shorter TTL.
export const FEED_PERSIST_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
export const FEED_PERSIST_NAME = "feed-cache-v1";
export const FEED_PERSIST_MAX_TABS = 8;
export const FEED_PERSIST_MAX_PAGES = 2;
export function persistFeedEntry(
  entry: TabFeed,
  limit = FEED_PERSIST_MAX_PAGES
): FeedPersistEntry {
  // Legacy entries have no page boundaries. Keep their complete pages rather
  // than pairing a truncated head with a later cursor and skipping content.
  // Archive access is opt-in and its cursor belongs to a separate endpoint.
  const primary = entry.pages
    .slice(0, entry.archiveStart)
    .map((page) => page.filter(cacheablePost));
  const anchorPage = entry.anchorId
    ? primary.findIndex((page) =>
        page.some((post) => post.id === entry.anchorId)
      )
    : -1;
  const start = entry.pageCursors
    ? homeWindowStart(primary.length, limit, anchorPage)
    : 0;
  const pages = entry.pageCursors
    ? primary.slice(start, start + limit)
    : primary;
  const end = start + pages.length;
  const pageCursors = entry.pageCursors?.slice(start, end);
  const cursor = pageCursors
    ? (pageCursors[pages.length - 1] ?? null)
    : entry.cursor;
  const anchorId =
    entry.anchorId &&
    pages.some((page) => page.some((post) => post.id === entry.anchorId))
      ? entry.anchorId
      : undefined;
  const truncated = end < primary.length;
  // Keep recent deep pages separate. Reusing their cursor would skip the gap online.
  const tail = truncated
    ? primary.slice(Math.max(end, primary.length - 2)).flat()
    : entry.offlineTail;
  const offlineTail = tail?.filter(cacheablePost).slice(-limit * 12);
  return {
    ...(anchorId ? { anchorId } : {}),
    windowStartedAt:
      entry.windowStartedAt ?? (start > 0 ? Date.now() : undefined),
    ...(offlineTail?.length ? { offlineTail } : {}),
    cursor,
    fetchedAt: entry.fetchedAt,
    hasMore: truncated || (entry.archiveStart === undefined && entry.hasMore),
    pageCursors,
    pages,
    stale: entry.stale || entry.status !== "success",
  };
}
export function feedCacheToSnapshot(
  now: number = Date.now()
): Record<string, FeedPersistEntry> {
  const out: Record<string, FeedPersistEntry> = {};
  // Access via get() would prune; read the live map through a fresh instance
  // is not possible, so snapshot only keys that still read fresh.
  // The cache below exposes keys() for this purpose.
  for (const key of feedCache.keys()) {
    const entry = feedCache.get(key);
    if (entry.pages.length === 0) {
      continue;
    }
    if (now - entry.fetchedAt > FEED_PERSIST_RETENTION_MS) {
      continue;
    }
    out[key] = persistFeedEntry(entry, pageLimit());
    if (Object.keys(out).length >= FEED_PERSIST_MAX_TABS) {
      break;
    }
  }
  return out;
}
// Restores persisted tabs as success entries with stale-while-revalidate:
// rows paint instantly, and tabs older than a minute refetch in the
// background on mount (use-feed treats stale as refetch-worthy but keeps
// showing the list, never the skeleton). Expired entries are skipped.
const HYDRATED_STALE_AFTER_MS = 60 * 1000;
export function restoreFeedCache(
  snapshot: Record<string, FeedPersistEntry>
): number {
  let restored = 0;
  const now = Date.now();
  for (const [key, entry] of Object.entries(snapshot)) {
    if (!entry || !Array.isArray(entry.pages) || entry.pages.length === 0) {
      continue;
    }
    if (
      !Number.isFinite(entry.fetchedAt) ||
      entry.fetchedAt > now ||
      now - entry.fetchedAt > FEED_PERSIST_RETENTION_MS ||
      (entry.windowStartedAt !== undefined &&
        (!Number.isFinite(entry.windowStartedAt) ||
          entry.windowStartedAt > now ||
          now - entry.windowStartedAt > homeWindowAge))
    ) {
      continue;
    }
    const current = feedCache.get(key);
    if (current.pages.length > 0 || current.status !== "idle") {
      continue;
    }
    // Old snapshots may contain a cursor beyond their saved pages.
    const backgroundRefresh =
      entry.stale === true ||
      !entry.pageCursors ||
      now - entry.fetchedAt > HYDRATED_STALE_AFTER_MS;
    feedCache.set(key, {
      offlineTail: Array.isArray(entry.offlineTail)
        ? entry.offlineTail.filter(cacheablePost)
        : undefined,
      anchorId:
        now - entry.fetchedAt <= homeWindowAge &&
        typeof entry.anchorId === "string"
          ? entry.anchorId
          : undefined,
      windowStartedAt: entry.windowStartedAt,
      restoredWindow:
        now - entry.fetchedAt <= homeWindowAge &&
        Boolean(entry.pageCursors?.length),
      cursor: typeof entry.cursor === "string" ? entry.cursor : null,
      error: null,
      fetchedAt: entry.fetchedAt,
      hasMore: entry.hasMore !== false,
      pageCursors: entry.pageCursors,
      pages: entry.pages.map((page) => page.filter(cacheablePost)),
      stale: backgroundRefresh,
      status: "success",
    });
    restored += 1;
  }
  return restored;
}
// Debounced file persist. Called after cache writes; coalesces bursts of
// view-count reconciles into one file write.
let persistTimer: ReturnType<typeof setTimeout> | null = null;
let persistHydrated = false;
export function markPersistHydrated(): void {
  persistHydrated = true;
}
export function scheduleFeedPersist(): void {
  if (!persistHydrated) {
    return;
  }
  if (persistTimer) {
    return;
  }
  persistTimer = setTimeout(() => {
    persistTimer = null;
    void (async () => {
      try {
        const { writeSnapshot } = await import("@/lib/cache/persistent-file");
        const tabs = feedCacheToSnapshot();
        await writeSnapshot<Record<string, FeedPersistEntry>>(
          FEED_PERSIST_NAME,
          {
            entries: { tabs: { data: tabs, fetchedAt: Date.now() } },
            version: 1,
          }
        );
      } catch {
        // Persistence must never break the feed.
      }
    })();
  }, 800);
}
// Hydrates the in-memory cache from disk once per launch. Returns restored
// tab count. Stale-while-revalidate: callers render cached rows instantly and
// still refetch in the background when stale.
let hydrationRequest: Promise<number> | null = null;
export function hydrateFeedCache(): Promise<number> {
  hydrationRequest ??= readFeedCacheFromDisk();
  return hydrationRequest;
}

async function readFeedCacheFromDisk(): Promise<number> {
  try {
    const { readSnapshot } = await import("@/lib/cache/persistent-file");
    const snap =
      await readSnapshot<Record<string, FeedPersistEntry>>(FEED_PERSIST_NAME);
    const wrapped = snap.entries["tabs"];
    const data = (wrapped?.data ?? {}) as Record<string, FeedPersistEntry>;
    const { safeFeedEntries } = await import("./feed-privacy");
    const count = restoreFeedCache(await safeFeedEntries(data));
    markPersistHydrated();
    return count;
  } catch {
    markPersistHydrated();
    return 0;
  }
}

// A cold-restored post can paint its account-scoped feed preview even when
// the complete detail has not yet been saved on this device.
export function findCachedFeedPost(
  postId: string,
  account: string | undefined = "guest"
): FeedPost | undefined {
  for (const key of feedCache.keys()) {
    if (key.split(":")[1] !== account) {
      continue;
    }
    const entry = feedCache.get(key);
    for (const page of entry.offlineTail
      ? [...entry.pages, entry.offlineTail]
      : entry.pages) {
      const post = page.find((candidate) => candidate.id === postId);
      if (post) {
        return post;
      }
    }
  }
  return undefined;
}
