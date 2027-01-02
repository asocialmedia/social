import { describe, expect, test } from "bun:test";

import { feedHeadFreshMs } from "@asm/protocols/discovery";

import type { FeedPost } from "../lib/feed-types";
import { mergeScheduledHead } from "./background-head";
import {
  FeedCache,
  feedHeadExpired,
  findCachedFeedPost,
  FEED_CACHE_RETENTION_MS,
  stageFeedHead,
  reconcileFeedHead,
  feedFetchStatus,
  clearFeedTopRequest,
  consumeFeedTop,
  flattenUniquePosts,
  prependPosts,
  requestFeedTop,
  subscribeFeedTopRequests,
  persistFeedEntry,
  restoreFeedCache,
  feedCache,
  feedCacheToSnapshot,
} from "./feed-store";

function post(id: string): FeedPost {
  return {
    _count: { bookmarks: 0, comments: 0, responses: 0, vote: 0 },
    attachments: [],
    bookmarks: [],
    createdAt: "2024-01-01T00:00:00.000Z",
    id,
    mentions: [],
    tags: [],
    userId: "u",
    vote: [],
  };
}

describe("flattenUniquePosts", () => {
  test("dedupes across pages", () => {
    expect(
      flattenUniquePosts([
        [post("a"), post("b")],
        [post("b"), post("c")],
      ]).map((item) => item.id)
    ).toEqual(["a", "b", "c"]);
  });
});

describe("prependPosts", () => {
  test("repeated head batches deduplicate within themselves and retain the pagination cursor", () => {
    const cache = new FeedCache();
    cache.applyPage("feed", [post("old")], "next-page", {}, false);
    const first = prependPosts(cache.get("feed").pages, [
      post("one"),
      post("one"),
    ]);
    cache.patch("feed", { pages: first.pages });
    const second = prependPosts(cache.get("feed").pages, [
      post("two"),
      post("one"),
    ]);
    cache.patch("feed", { pages: second.pages });
    expect(cache.get("feed").pages[0]?.map((item) => item.id)).toEqual([
      "two",
      "one",
      "old",
    ]);
    expect(cache.get("feed").cursor).toBe("next-page");
    expect(cache.get("feed").hasMore).toBe(true);
  });
  test("prepends unseen to page one only", () => {
    const { added, pages } = prependPosts(
      [[post("b")], [post("c")]],
      [post("a"), post("b")]
    );
    expect(added).toBe(true);
    expect(pages[0]?.map((item) => item.id)).toEqual(["a", "b"]);
    expect(pages[1]?.map((item) => item.id)).toEqual(["c"]);
  });

  test("no-ops on empty input or empty cache", () => {
    expect(prependPosts([[post("a")]], []).added).toBe(false);
    expect(prependPosts([], [post("a")]).added).toBe(false);
    expect(prependPosts([[post("a")]], [post("a")]).added).toBe(false);
  });
});

describe("FeedCache", () => {
  test("refresh, pagination and failed requests retain the last completed pages across relaunch", () => {
    for (const status of ["refreshing", "loading-more", "error"] as const) {
      feedCache.clear();
      feedCache.applyPage("saved", [post("retained")], "next-page", {}, false);
      const fetchedAt = Date.now() - 120_000;
      feedCache.patch("saved", { fetchedAt });
      feedCache.patch("saved", {
        error: status === "error" ? "Offline" : null,
        status,
      });
      const snapshot = feedCacheToSnapshot();
      expect(snapshot.saved?.pages[0]?.[0]?.id).toBe("retained");
      expect(snapshot.saved?.fetchedAt).toBe(fetchedAt);
      feedCache.clear();
      restoreFeedCache(snapshot);
      const restored = feedCache.get("saved");
      expect(restored.status).toBe("success");
      expect(restored.error).toBeNull();
      expect(restored.cursor).toBe("next-page");
      expect(restored.stale).toBe(true);
      expect(restored.pages[0]?.[0]?.id).toBe("retained");
    }
    feedCache.clear();
  });
  test("an interrupted refresh revalidates even when its completed pages are recent", () => {
    feedCache.clear();
    feedCache.applyPage("recent", [post("cached")], null, {}, false);
    feedCache.patch("recent", { status: "refreshing" });
    const snapshot = feedCacheToSnapshot();
    feedCache.clear();
    restoreFeedCache(snapshot);
    expect(feedCache.get("recent").stale).toBe(true);
    feedCache.clear();
  });
  test("disk truncation resumes at the saved page boundary without skipping posts", () => {
    const cache = new FeedCache();
    cache.applyPage("k", [post("a")], "page2", {}, false);
    cache.applyPage("k", [post("b")], "page3", {}, true);
    const final = cache.applyPage("k", [post("c")], null, {}, true);
    const saved = persistFeedEntry(final);
    expect(saved.pages).toHaveLength(2);
    expect(saved.cursor).toBe("page3");
    expect(saved.hasMore).toBe(true);
    feedCache.clear();
    restoreFeedCache({ k: saved });
    expect(feedCache.get("k").cursor).toBe("page3");
    expect(
      feedCache
        .get("k")
        .pages.flat()
        .map((entry) => entry.id)
    ).toEqual(["a", "b"]);
    feedCache.clear();
  });

  test("hydration preserves the original age and cannot overwrite a live request", () => {
    feedCache.clear();
    const fetchedAt = Date.now() - 120_000;
    const saved = {
      cursor: null,
      fetchedAt,
      hasMore: false,
      pageCursors: [null],
      pages: [[post("saved")]],
    };
    restoreFeedCache({ k: saved });
    expect(feedCache.get("k").fetchedAt).toBe(fetchedAt);
    expect(feedCache.get("k").stale).toBe(true);
    feedCache.patch("live", { status: "loading" });
    restoreFeedCache({ live: saved });
    expect(feedCache.get("live").status).toBe("loading");
    expect(feedCache.get("live").pages).toEqual([]);
    feedCache.clear();
  });

  test("legacy snapshots revalidate instead of trusting mismatched cursors", () => {
    feedCache.clear();
    restoreFeedCache({
      legacy: {
        cursor: "distant",
        fetchedAt: Date.now(),
        hasMore: true,
        pages: [[post("a")]],
      },
    });
    expect(feedCache.get("legacy").stale).toBe(true);
    feedCache.clear();
  });
  test("applies pages with dedupe-ready shape", () => {
    const cache = new FeedCache();
    const feed = cache.applyPage("k", [post("a")], "c1", {}, false);
    expect(feed.status).toBe("success");
    expect(feed.hasMore).toBe(true);
    expect(feed.cursor).toBe("c1");
    const appended = cache.applyPage("k", [post("b")], null, {}, true);
    expect(appended.pages).toHaveLength(2);
    expect(appended.hasMore).toBe(false);
  });

  test("missing keys read as idle", () => {
    expect(new FeedCache().get("nope").status).toBe("idle");
  });

  test("retention drops old entries", () => {
    let now = 1000;
    const cache = new FeedCache(() => now);
    cache.applyPage("k", [post("a")], null, {}, false);
    now += 31 * 60 * 1000;
    expect(cache.get("k").status).toBe("idle");
  });

  test("invalidate marks stale, clear drops all", () => {
    const cache = new FeedCache();
    cache.applyPage("a", [post("x")], null, {}, false);
    cache.applyPage("b", [post("y")], null, {}, false);
    cache.invalidate("a");
    expect(cache.get("a").stale).toBe(true);
    expect(cache.get("b").stale).toBe(false);
    cache.invalidateAll();
    expect(cache.get("b").stale).toBe(true);
    cache.clear();
    expect(cache.get("a").status).toBe("idle");
  });

  test("an idle mounted feed keeps its posts and cursor while unused tabs expire", () => {
    let now = 0;
    const cache = new FeedCache(() => now);
    const release = cache.retain("reading");
    cache.applyPage("reading", [post("visible")], "next", {}, false);
    cache.applyPage("unused", [post("old")], null, {}, false);
    now = FEED_CACHE_RETENTION_MS * 2;
    expect(cache.keys()).toEqual(["reading"]);
    expect(cache.get("reading").status).toBe("success");
    expect(cache.get("reading").pages[0]?.[0]?.id).toBe("visible");
    expect(cache.get("reading").cursor).toBe("next");
    release();
    now += FEED_CACHE_RETENTION_MS;
    expect(cache.get("reading").status).toBe("success");
    now += 1;
    expect(cache.get("reading").status).toBe("idle");
  });

  test("retention waits for every reader and release is idempotent", () => {
    let now = 0;
    const cache = new FeedCache(() => now);
    const releaseFirst = cache.retain("a");
    const releaseSecond = cache.retain("a");
    cache.applyPage("a", [post("visible")], null, {}, false);
    releaseFirst();
    releaseFirst();
    now = FEED_CACHE_RETENTION_MS * 2;
    expect(cache.get("a").status).toBe("success");
    releaseSecond();
    now += FEED_CACHE_RETENTION_MS + 1;
    expect(cache.get("a").status).toBe("idle");
  });
});

describe("FeedCache.updatePostEverywhere", () => {
  test("patches one post across tabs and notifies", () => {
    const cache = new FeedCache();
    cache.applyPage("a", [post("x")], null, {}, false);
    cache.applyPage("b", [post("x")], null, {}, false);
    let notifications = 0;
    const stop = cache.subscribe(() => {
      notifications += 1;
    });
    cache.updatePostEverywhere("x", { viewCount: 42 });
    expect(cache.get("a").pages[0]?.[0]?.viewCount).toBe(42);
    expect(cache.get("b").pages[0]?.[0]?.viewCount).toBe(42);
    expect(notifications).toBe(1);
    stop();
    cache.updatePostEverywhere("x", { viewCount: 43 });
    expect(notifications).toBe(1);
  });

  test("reports only the tabs that actually contain the post", () => {
    const cache = new FeedCache();
    cache.applyPage("a", [post("x")], null, {}, false);
    cache.applyPage("b", [post("y")], null, {}, false);
    const seen: (ReadonlySet<string> | null | undefined)[] = [];
    const stop = cache.subscribe((changedKeys) => {
      seen.push(changedKeys);
    });
    cache.updatePostEverywhere("x", { viewCount: 42 });
    expect(seen.length).toBe(1);
    expect(seen[0]?.has("a")).toBe(true);
    expect(seen[0]?.has("b")).toBe(false);
    stop();
  });

  test("scopes invalidation to its own tab", () => {
    const cache = new FeedCache();
    cache.applyPage("a", [post("x")], null, {}, false);
    const seen: (ReadonlySet<string> | null | undefined)[] = [];
    const stop = cache.subscribe((changedKeys) => {
      seen.push(changedKeys);
    });
    cache.invalidate("a");
    expect(seen).toEqual([new Set(["a"])]);
    stop();
  });
});

describe("FeedCache.showPublishedPost", () => {
  test("puts a published post at the head of a tab that already has pages", () => {
    const cache = new FeedCache();
    cache.applyPage(
      "latest:u1",
      [post("old1"), post("old2")],
      "cursor1",
      {},
      false
    );
    cache.showPublishedPost("latest:u1", post("fresh"));
    const entry = cache.get("latest:u1");
    expect(entry.pages[0]?.map((item) => item.id)).toEqual([
      "fresh",
      "old1",
      "old2",
    ]);
    // The cursor is untouched: the optimistic post is not a page boundary.
    expect(entry.cursor).toBe("cursor1");
    expect(entry.stale).toBe(false);
  });

  test("seeds a tab that was never fetched, marked stale so it refetches", () => {
    const cache = new FeedCache();
    cache.showPublishedPost("latest:u1", post("fresh"));
    const entry = cache.get("latest:u1");
    expect(entry.status).toBe("success");
    expect(entry.pages[0]?.map((item) => item.id)).toEqual(["fresh"]);
    // Stale is what makes the list refetch the real first page on mount; without
    // it the single optimistic post would BE the tab forever.
    expect(entry.stale).toBe(true);
  });

  test("never duplicates a post that is already cached", () => {
    const cache = new FeedCache();
    cache.applyPage("latest:u1", [post("a")], null, {}, false);
    cache.showPublishedPost("latest:u1", post("a"));
    expect(cache.get("latest:u1").pages[0]?.map((item) => item.id)).toEqual([
      "a",
    ]);
  });

  test("notifies subscribers so the list re-renders", () => {
    const cache = new FeedCache();
    let notifications = 0;
    cache.subscribe(() => {
      notifications += 1;
    });
    cache.showPublishedPost("latest:u1", post("fresh"));
    expect(notifications).toBe(1);
  });
});

describe("feed top request", () => {
  test("is claimed once, and only by the feed that asked for it", () => {
    requestFeedTop("latest");
    expect(consumeFeedTop("personalized")).toBe(false);
    expect(consumeFeedTop("latest")).toBe(true);
    expect(consumeFeedTop("latest")).toBe(false);
  });

  test("a later request replaces an unclaimed one", () => {
    requestFeedTop("latest");
    requestFeedTop("trending");
    expect(consumeFeedTop("latest")).toBe(false);
    expect(consumeFeedTop("trending")).toBe(true);
  });

  test("can be dropped so a stale request cannot hijack a later visit", () => {
    requestFeedTop("latest");
    clearFeedTopRequest();
    expect(consumeFeedTop("latest")).toBe(false);
  });

  test("notifies subscribers, so a feed already on screen can react", () => {
    // This is the case a tab switch cannot cover: publishing while already on
    // Latest changes none of that list's props, so without the subscription
    // the request would go unnoticed and linger.
    let notified = 0;
    const unsubscribe = subscribeFeedTopRequests(() => {
      notified += 1;
    });
    requestFeedTop("latest");
    unsubscribe();
    requestFeedTop("latest");
    expect(notified).toBe(1);
    clearFeedTopRequest();
  });
});

describe("FeedCache batched reconciliation", () => {
  test("one server batch notifies once and preserves unchanged pages and rows", () => {
    const cache = new FeedCache();
    cache.applyPage("latest", [post("a"), post("b")], "next", {}, false);
    cache.applyPage("latest", [post("c")], null, {}, true);
    cache.applyPage("trending", [post("a")], null, {}, false);
    cache.applyPage("following", [post("d")], null, {}, false);
    const before = cache.get("latest");
    const untouchedFeed = cache.get("following");
    const notifications: (ReadonlySet<string> | null | undefined)[] = [];
    cache.subscribe((keys) => {
      notifications.push(keys);
    });
    cache.updatePostsEverywhere(
      new Map([
        ["a", { viewCount: 42 }],
        ["b", { viewCount: 7 }],
      ])
    );
    expect(notifications).toEqual([new Set(["latest", "trending"])]);
    expect(cache.get("latest").pages[1]).toBe(before.pages[1]);
    expect(cache.get("following")).toBe(untouchedFeed);
    expect(cache.get("trending").pages[0]?.[0]?.viewCount).toBe(42);
    const after = cache.get("latest");
    cache.updatePostsEverywhere(
      new Map([
        ["a", { viewCount: 42 }],
        ["missing", { viewCount: 1 }],
      ])
    );
    expect(cache.get("latest")).toBe(after);
    expect(notifications).toHaveLength(1);
  });

  test("loading a neighbour only notifies its own feed", () => {
    const cache = new FeedCache();
    const seen: (ReadonlySet<string> | null | undefined)[] = [];
    cache.subscribe((keys) => {
      seen.push(keys);
    });
    cache.patch("trending", { status: "loading" });
    expect(seen).toEqual([new Set(["trending"])]);
    cache.invalidateAll();
    expect(seen[1]).toBe(null);
  });
});

test("next-day launch paints stale disk rows with their original age until refresh", () => {
  feedCache.clear();
  const fetchedAt = Date.now() - 24 * 60 * 60 * 1000;
  const saved = {
    cursor: null,
    fetchedAt,
    hasMore: false,
    pageCursors: [null],
    pages: [[post("yesterday")]],
  };
  expect(restoreFeedCache({ "latest:viewer": saved })).toBe(1);
  const entry = feedCache.get("latest:viewer");
  expect(entry.pages[0]?.[0]?.id).toBe("yesterday");
  expect(entry.fetchedAt).toBe(fetchedAt);
  expect(entry.stale).toBe(true);
  expect(
    restoreFeedCache({
      expired: { ...saved, fetchedAt: Date.now() - 8 * 24 * 60 * 60 * 1000 },
    })
  ).toBe(0);
  expect(
    restoreFeedCache({ future: { ...saved, fetchedAt: Date.now() + 60_000 } })
  ).toBe(0);
  feedCache.clear();
});

test("silent startup revalidation updates counts and retains deep feed history", () => {
  const old = post("old");
  const updated = { ...old, _count: { ...old._count, vote: 9 } };
  const deep = post("deep");
  const cache = new FeedCache();
  cache.applyPage("feed", [old], "older-page", {}, false);
  cache.applyPage("feed", [deep], "next-page", {}, true);
  const staged = stageFeedHead(cache.get("feed").pages, [
    post("arrival"),
    deep,
    updated,
    post("arrival"),
  ]);
  expect(staged.unseen.map((item) => item.id)).toEqual(["arrival"]);
  cache.patch("feed", {
    pages: staged.pages,
    status: "success",
  });
  expect(
    flattenUniquePosts(cache.get("feed").pages).map((item) => item.id)
  ).toEqual(["old", "deep"]);
  expect(flattenUniquePosts(cache.get("feed").pages)[0]?._count?.vote).toBe(9);
  const accepted = prependPosts(staged.pages, staged.unseen);
  expect(flattenUniquePosts(accepted.pages).map((item) => item.id)).toEqual([
    "arrival",
    "old",
    "deep",
  ]);
  expect(cache.get("feed").cursor).toBe("next-page");
  expect(cache.get("feed").pageCursors).toEqual(["older-page", "next-page"]);
  expect(cache.get("feed").status).toBe("success");
});

test("only an explicit pull refresh drives the refresh indicator", () => {
  expect(feedFetchStatus("replace", true, false)).toBe("success");
  expect(feedFetchStatus("replace", true, true)).toBe("refreshing");
  expect(feedFetchStatus("replace", false, false)).toBe("loading");
  expect(feedFetchStatus("append", true, false)).toBe("loading-more");
});

test("pagination and local edits cannot make an old head fresh or cycle cursors", () => {
  let now = 100;
  const cache = new FeedCache(() => now);
  cache.applyPage("k", [post("a")], "one", {}, false);
  now = 500;
  cache.applyPage("k", [post("b")], "two", {}, true);
  cache.showPublishedPost("k", post("local"));
  const entry = cache.applyPage("k", [post("c")], "one", {}, true);
  expect(entry.fetchedAt).toBe(100);
  expect(entry.hasMore).toBe(false);
  expect(entry.cursor).toBeNull();
});

test("opt-in archive cursors do not leak into restored Latest", () => {
  const cache = new FeedCache();
  cache.applyPage("latest", [post("new")], null, {}, false);
  const entry = cache.applyPage(
    "latest",
    [post("old")],
    "archive-token",
    {},
    true,
    true
  );
  expect(entry.archiveStart).toBe(1);
  expect(persistFeedEntry(entry)).toMatchObject({
    hasMore: false,
    cursor: null,
    pages: [entry.pages[0]],
  });
  expect(
    cache.applyPage("latest", [post("fresh")], null, {}, false).archiveStart
  ).toBeUndefined();
});

test("scoped cold previews match only the owning account and retained anchors", () => {
  const key = "latest:owner:network:en-US:asm";
  feedCache.clear();
  feedCache.applyPage(key, [post("first"), post("saved")], null, {}, false);
  feedCache.rememberAnchor(key, "saved");
  const snapshot = feedCacheToSnapshot();
  feedCache.clear();
  restoreFeedCache(snapshot);
  expect(feedCache.get(key).anchorId).toBe("saved");
  expect(findCachedFeedPost("saved", "owner")?.id).toBe("saved");
  expect(findCachedFeedPost("saved", "asm")).toBeUndefined();
  feedCache.rememberAnchor(key, "missing");
  expect(feedCacheToSnapshot()[key]?.anchorId).toBeUndefined();
  feedCache.clear();
});

describe("scheduled feed reads", () => {
  const key = "latest:alice:profile1";
  const head = {
    cacheKey: key,
    page: { posts: [post("recent")], nextCursor: "recent-next" },
  };
  test("cold start uses a matching preview and revalidates it", () => {
    const cache = new FeedCache();
    const result = mergeScheduledHead(cache.get(key), key, head, 200, 210);
    expect(result.pages[0]?.[0]?.id).toBe("recent");
    expect(result.cursor).toBe("recent-next");
    expect(result.stale).toBe(true);
  });
  test("resuming preserves anchors and continuation while rejecting stale or foreign previews", () => {
    const cache = new FeedCache(() => 100);
    cache.applyPage(key, [post("read")], "saved-next", {}, false);
    cache.rememberAnchor(key, "read");
    const entry = cache.get(key);
    const merged = mergeScheduledHead(entry, key, head, 200, 210);
    expect(merged.anchorId).toBe("read");
    expect(merged.cursor).toBe("saved-next");
    expect(merged.pages.flat().map((item) => item.id)).toEqual([
      "recent",
      "read",
    ]);
    expect(
      mergeScheduledHead(entry, "latest:bob:profile1", head, 200, 210)
    ).toBe(entry);
    expect(mergeScheduledHead(entry, key, head, 90, 210)).toBe(entry);
    expect(mergeScheduledHead(entry, key, head, 250, 210)).toBe(entry);
    expect(mergeScheduledHead(entry, key, head, 200, 2_000_000)).toBe(entry);
  });
});

test("blocked authors cannot return via stale pages, quotes or a late disk restore", () => {
  const cache = new FeedCache();
  const original = post("a");
  const quote = {
    ...post("b"),
    userId: "other",
    parentPost: { userId: "u", createdAt: original.createdAt },
  };
  const visible = { ...post("c"), userId: "other" };
  const before = cache.applyPage(
    "feed",
    [original, quote, visible],
    "cursor",
    {},
    false
  );
  cache.setAuthorBlocked("u", true);
  expect(
    cache
      .get("feed")
      .pages.flat()
      .map((row) => row.id)
  ).toEqual(["c"]);
  cache.set("late", before);
  expect(
    cache
      .get("late")
      .pages.flat()
      .map((row) => row.id)
  ).toEqual(["c"]);
  expect(
    cache.applyPage("feed", [original], "next", {}, true).pages.flat()
  ).toHaveLength(1);
  cache.setAuthorBlocked("u", false);
  expect(cache.get("feed").pages.flat()).toHaveLength(1);
  expect(
    cache.applyPage("feed", [original], null, {}, false).pages.flat()
  ).toHaveLength(1);
});

test("blocking a Bluesky author removes cached ASM quotes and prevents late restores", () => {
  const cache = new FeedCache();
  const quote = {
    ...post("quote"),
    externalParent: { uri: "at://did:plc:a/app.bsky.feed.post/123" },
  };
  const unrelated = {
    ...post("other"),
    externalParent: { uri: "at://did:plc:ab/app.bsky.feed.post/123" },
  };
  const snapshot = cache.applyPage(
    "latest",
    [quote, unrelated],
    null,
    {},
    false
  );
  cache.setAuthorBlocked("did:plc:a", true);
  expect(cache.get("latest").pages.flat()).toEqual([unrelated]);
  cache.set("restored", snapshot);
  expect(cache.get("restored").pages.flat()).toEqual([unrelated]);
  cache.setAuthorBlocked("did:plc:a", false);
  expect(
    cache.applyPage("latest", [quote], null, {}, false).pages.flat()
  ).toEqual([quote]);
});

test("a retained head expires at the freshness boundary even after clock rollback", () => {
  expect(feedHeadExpired(0, feedHeadFreshMs)).toBe(false);
  expect(feedHeadExpired(100, 99)).toBe(true);
  expect(feedHeadExpired(100, 99 + feedHeadFreshMs)).toBe(false);
  expect(feedHeadExpired(100, 100 + feedHeadFreshMs)).toBe(true);
});

test("offline tail keeps recent ASM rows without advancing the online cursor and honors blocks", () => {
  const cache = new FeedCache();
  for (let index = 0; index < 12; index += 1) {
    cache.applyPage(
      "deep",
      [{ ...post(String(index)), userId: `author${index}` }],
      `after${index}`,
      {},
      index > 0
    );
  }
  const snapshot = persistFeedEntry(cache.get("deep"), 8);
  expect(snapshot.pages).toHaveLength(8);
  expect(snapshot.cursor).toBe("after7");
  expect(snapshot.offlineTail?.map((row) => row.id)).toEqual(["10", "11"]);
  cache.set("restored", { ...cache.get("deep"), ...snapshot });
  cache.setAuthorBlocked("author11", true);
  expect(cache.get("restored").offlineTail?.map((row) => row.id)).toEqual([
    "10",
  ]);
  cache.applyPage("restored", [post("fresh")], null, {}, false);
  expect(cache.get("restored").offlineTail).toBeUndefined();
});

test("platform reinstatement and personal unblocking are independent", () => {
  const cache = new FeedCache();
  const refresh = () =>
    cache.applyPage("latest", [post("one")], null, {}, false).pages.flat();
  expect(refresh()).toHaveLength(1);
  cache.setAuthorSuspended("u", true);
  expect(cache.get("latest").pages.flat()).toEqual([]);
  cache.setAuthorBlocked("u", true);
  cache.setAuthorSuspended("u", false);
  expect(refresh()).toEqual([]);
  cache.setAuthorSuspended("u", true);
  cache.setAuthorBlocked("u", false);
  expect(refresh()).toEqual([]);
  cache.setAuthorSuspended("u", false);
  expect(refresh()).toHaveLength(1);
});

test("a native tail finishing after a head acceptance cannot duplicate that post", () => {
  const cache = new FeedCache();
  cache.applyPage("active", [post("earlier")], "next", {}, false);
  cache.showPublishedPost("active", post("queued"));
  const result = cache.applyPage(
    "active",
    [post("queued"), post("tail")],
    "more",
    {},
    true
  );
  expect(result.pages.flat().map((item) => item.id)).toEqual([
    "queued",
    "earlier",
    "tail",
  ]);
  expect(result.cursor).toBe("more");
});

test("a retained opening honors a reordered live head without discarding the cached tail", () => {
  const pages = [
    [post("A"), post("B")],
    [post("C"), post("D")],
  ];
  const head = [post("C"), post("E"), post("A"), post("C")];
  expect(
    reconcileFeedHead(pages, head).map((page) => page.map((item) => item.id))
  ).toEqual([["C", "E", "A", "B"], ["D"]]);
  expect(stageFeedHead(pages, head).pages).toEqual(pages);
});

test("deep bookmarks keep consecutive native pages with their own cursor and expire after twelve hours", () => {
  const cache = new FeedCache();
  const key = "personalized:deep:scope:en";
  for (let i = 0; i < 15; i += 1) {
    cache.applyPage(
      key,
      [post(String(i))],
      i === 14 ? null : `after${i}`,
      {},
      i > 0
    );
  }
  cache.rememberAnchor(key, "9");
  const snapshot = persistFeedEntry(cache.get(key), 8);
  expect(snapshot.pages.flat().map((item) => item.id)).toEqual([
    "6",
    "7",
    "8",
    "9",
    "10",
    "11",
    "12",
    "13",
  ]);
  expect(snapshot.pageCursors?.[0]).toBe("after6");
  expect(snapshot.cursor).toBe("after13");
  expect(snapshot.anchorId).toBe("9");
  expect(snapshot.hasMore).toBe(true);
  cache.rememberAnchor(key, "14");
  const end = persistFeedEntry(cache.get(key), 2);
  expect(end.pages.flat().map((item) => item.id)).toEqual(["13", "14"]);
  expect(end.cursor).toBeNull();
  expect(end.hasMore).toBe(false);
  feedCache.clear();
  expect(
    restoreFeedCache({
      [key]: { ...end, windowStartedAt: Date.now() - 43_200_001 },
    })
  ).toBe(0);
  expect(restoreFeedCache({ [key]: end })).toBe(1);
  expect(feedCache.get(key).anchorId).toBe("14");
  feedCache.clear();
});
