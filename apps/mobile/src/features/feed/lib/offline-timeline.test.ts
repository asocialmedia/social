import { expect, mock, test } from "bun:test";

import type { ExternalPost } from "@asm/protocols/contracts";

import {
  updateConnectivity,
  useConnectivity,
} from "@/lib/network/connectivity";

import { receivedAt } from "./bluesky-feed";

const disk = new Map<string, unknown>();
let cutoff: string | null = null;
const written = Promise.withResolvers<boolean>();
mock.module("@/lib/cache/persistent-file", () => ({
  readSnapshot: (file: string) => disk.get(file) ?? { entries: {}, version: 1 },
  writeSnapshot: (file: string, value: unknown) => {
    disk.set(file, value);
    written.resolve(true);
  },
}));
mock.module("expo-secure-store", () => ({
  getItemAsync: () => Promise.resolve(cutoff),
}));
const { rememberViewed, viewedTimeline, clearViewedTimelines } =
  await import("./offline-timeline");

test("duplicate connectivity events only announce one recovery", () => {
  updateConnectivity(true);
  expect(useConnectivity.getState().restores).toBe(0);
  updateConnectivity(false);
  updateConnectivity(false);
  expect(useConnectivity.getState().offline).toBe(true);
  updateConnectivity(true);
  updateConnectivity(true);
  expect(useConnectivity.getState()).toEqual({ offline: false, restores: 1 });
});

test("bounded viewing history respects identity, feed, age, request-time block cutoff and logout", async () => {
  const scope = "latest:alice:v8:default:all:en";
  const now = Date.now();
  const posts = Array.from({ length: 155 }, (_, i) => external(String(i)));
  for (const item of posts) {
    receivedAt.set(item, now);
  }
  rememberViewed(scope, [
    ...posts,
    ...posts.slice(-2),
    external("not-fetched"),
  ]);
  await written.promise;
  const method = Object.getOwnPropertyDescriptor(Array.prototype, "toReversed");
  try {
    expect(Reflect.deleteProperty(Array.prototype, "toReversed")).toBe(true);
    const saved = await viewedTimeline(scope);
    expect(saved).toHaveLength(144);
    expect(saved[0]?.id).toBe(external("154").id);
    expect(saved.at(-1)?.id).toBe(external("11").id);
  } finally {
    if (method) {
      Reflect.defineProperty(Array.prototype, "toReversed", method);
    }
  }
  expect(await viewedTimeline(scope.replace("alice", "bob"))).toEqual([]);
  expect(await viewedTimeline(scope.replace("all", "asm"))).toEqual([]);
  cutoff = String(now);
  expect(await viewedTimeline(scope)).toEqual([]);
  cutoff = null;
  const time = Date.now;
  try {
    Date.now = () => now + 86_400_001;
    expect(await viewedTimeline(scope)).toEqual([]);
  } finally {
    Date.now = time;
  }
  clearViewedTimelines();
  await Bun.sleep(0);
  expect(await viewedTimeline(scope)).toEqual([]);
});
function external(id: string): ExternalPost {
  return {
    author: {
      displayName: "Example",
      handle: "example.test",
      id: "did:web:example.test",
      labels: [],
      source: "bluesky",
      upstreamCounts: {},
      url: "https://bsky.app/profile/example.test",
    },
    createdAt: "2026-10-17T10:00:00.000Z",
    id: `at://did:web:example.test/app.bsky.feed.post/${id}`,
    indexedAt: "2026-10-17T10:00:01.000Z",
    labels: [],
    languages: [],
    media: [],
    revision: "cid",
    segments: [{ text: id }],
    source: "bluesky",
    text: id,
    upstreamCounts: { likes: 0, quotes: 0, replies: 0, reposts: 0 },
    url: `https://bsky.app/profile/example.test/post/${id}`,
  };
}

const {
  rememberHomePreview,
  preloadHomePreview,
  useHomePreview,
  previewForScope,
  clearHomePreview,
} = await import("./home-preview");

function readPreview(scope: string) {
  return (
    previewForScope(useHomePreview.getState().head, scope)
      ?.map((post) => post.text)
      .join(",") ?? ""
  );
}

test("Home restores only an ordered, safe first screen for the exact feed", async () => {
  const scope = "latest:alice:v9:safe:default:3:exact:0:all:en";
  const now = Date.now();
  const listed = Array.from({ length: 8 }, (_, index) =>
    external(String(index))
  );
  const sensitive = { ...external("sensitive"), labels: ["porn"] };
  const expired = external("expired");
  const future = external("future");
  const federated = external("federated");
  const mastodon = {
    ...federated,
    source: "mastodon" as const,
    author: { ...federated.author, source: "mastodon" as const },
  };
  const posts = [expired, future, sensitive, mastodon, ...listed];
  for (const post of posts) {
    receivedAt.set(post, now);
  }
  receivedAt.set(expired, now - 86_400_001);
  receivedAt.set(future, now + 60_000);
  await rememberHomePreview(scope, [external("unverified"), ...posts]);
  expect(JSON.stringify(disk.get("viewed-home-v1-head"))).not.toMatch(
    /sensitive|federated|unverified/
  );
  await preloadHomePreview();
  expect(readPreview(scope)).toBe("0,1,2,3");
  for (const other of ["alice", "latest", "default", "all", "en", ":3:"]) {
    expect(readPreview(scope.replace(other, "other"))).toBe("");
  }
  await rememberHomePreview(scope, listed);
  await preloadHomePreview();
  expect(readPreview(scope)).toBe("0,1,2,3,4,5");
  const pending = preloadHomePreview();
  clearViewedTimelines();
  await pending;
  expect(readPreview(scope)).toBe("");
  await clearHomePreview();
});

test("a block cutoff discards a late head and a live empty response supersedes the preview", async () => {
  const scope = "following:alice:scope:all:en";
  const old = external("old");
  const recent = external("recent");
  const now = Date.now();
  receivedAt.set(old, now - 5);
  receivedAt.set(recent, now);
  cutoff = String(now - 2);
  try {
    await rememberHomePreview(scope, [old, recent]);
    await preloadHomePreview();
    expect(readPreview(scope)).toBe("recent");
    await rememberHomePreview(scope, []);
    await preloadHomePreview();
    expect(readPreview(scope)).toBe("");
  } finally {
    cutoff = null;
    await clearHomePreview();
  }
});

test("Home primes the scheduled ASM page only for the still-active reader", async () => {
  const { HEAD_CACHE, preloadScheduledHead } =
    await import("../state/background-head");
  const { feedCache } = await import("../state/feed-store");
  const cacheKey = "latest:alice:scope:en";
  const fetchedAt = Date.now();
  const page = {
    nextCursor: "older",
    posts: [
      {
        id: "prepared",
        userId: "author",
        createdAt: new Date(fetchedAt).toISOString(),
      },
    ],
  };
  disk.set(HEAD_CACHE, {
    entries: { head: { data: { cacheKey, page }, fetchedAt } },
    version: 1,
  });
  try {
    await preloadScheduledHead("bob", () => "bob");
    await preloadScheduledHead("alice", () => "bob");
    expect(feedCache.get(cacheKey).pages).toHaveLength(0);
    const old = { ...page.posts[0], id: "old" };
    const { restoreFeedCache } = await import("../state/feed-store");
    restoreFeedCache({
      [cacheKey]: {
        fetchedAt: fetchedAt - 500,
        pages: [[old]],
        hasMore: true,
        cursor: "older",
        pageCursors: ["older"],
      },
    });
    await preloadScheduledHead("alice", () => "alice");
    expect(feedCache.get(cacheKey).pages[0]?.[0]?.id).toBe("old");
    feedCache.clear();
    await preloadScheduledHead("alice", () => "alice");
    expect(feedCache.get(cacheKey)).toMatchObject({
      cursor: "older",
      pages: [[{ id: "prepared" }]],
      stale: true,
      status: "success",
    });
  } finally {
    disk.delete(HEAD_CACHE);
    feedCache.clear();
  }
});

const {
  clearHomePosition,
  homePositionTarget,
  positionForHome,
  preloadHomePosition,
  rememberHomePosition,
  settleHomePosition,
} = await import("./home-position");

test("a restart resumes the exact Bluesky URI and intra-card offset with a bounded eligible window", async () => {
  const scope = "personalized:alice:scope:all:en";
  const now = Date.now();
  const posts = Array.from({ length: 7 }, (_, index) =>
    external(String(index))
  );
  for (const post of posts) {
    receivedAt.set(post, now);
  }
  const id = `bluesky:${posts[0].id}`;
  await rememberHomePosition(scope, id, 318, posts);
  await preloadHomePosition();
  const resume = positionForHome(scope);
  expect(resume?.id).toBe(id);
  expect(resume?.inset).toBe(318);
  expect(resume?.preview.map((item) => item.id)).toEqual(
    posts.slice(0, 4).map((item) => item.id)
  );
  for (const segment of ["personalized", "alice", "scope", "all", "en"]) {
    expect(positionForHome(scope.replace(segment, "changed"))).toBeUndefined();
  }
  await clearHomePosition("latest:bob:other:all:en");
  expect(positionForHome(scope)).toBeDefined();
  cutoff = String(now);
  try {
    await preloadHomePosition();
    expect(positionForHome(scope)).toBeUndefined();
  } finally {
    cutoff = null;
  }
  await rememberHomePosition(scope, "asm:123", 12, []);
  await preloadHomePosition();
  expect(positionForHome(scope)).toEqual({
    id: "asm:123",
    inset: 12,
    following: [],
    preview: [],
  });
  const pending = preloadHomePosition();
  clearViewedTimelines();
  await pending;
  expect(positionForHome(scope)).toBeUndefined();
  await clearHomePreview();
  await preloadHomePosition();
  expect(positionForHome(scope)).toBeUndefined();
});

test("a stale bookmark cannot move a new reading session", async () => {
  const scope = "personalized:alice:scope:all:en";
  const data = {
    id: "asm:1",
    inset: 125,
    preview: [],
    following: [],
    order: ["asm:1"],
  };
  disk.set("viewed-home-v1-position", {
    entries: { [scope]: { data, fetchedAt: Date.now() - 43_200_001 } },
    version: 1,
  });
  await preloadHomePosition();
  expect(positionForHome(scope)).toBeUndefined();
  await clearHomePreview();
});

test("positions never copy unverified, expired, explicit or mismatched media to the reading window", async () => {
  const scope = "personalized:alice:scope:all:en";
  const hidden = { ...external("hidden"), labels: ["porn"] };
  const expired = external("expired");
  const mismatch = external("other");
  receivedAt.set(hidden, Date.now());
  receivedAt.set(expired, Date.now() - 86_400_001);
  receivedAt.set(mismatch, Date.now());
  for (const item of [hidden, expired, external("unverified"), mismatch]) {
    const id = `bluesky:${item === mismatch ? hidden.id : item.id}`;
    void rememberHomePosition(scope, id, 20, [item]);
    expect(positionForHome(scope)?.preview).toEqual([]);
  }
  await clearHomePosition(scope);
  await preloadHomePosition();
  expect(positionForHome(scope)).toBeUndefined();
});

test("position checks follow late row measurement and stop on the first touch", () => {
  const queue: (() => void)[] = [];
  let engaged = false;
  let offset = 0;
  let top = 500;
  let complete = false;
  const start = () =>
    settleHomePosition(
      () => {
        if (engaged) {
          return false;
        }
        offset = top + 119;
        return true;
      },
      () => {
        complete = true;
      },
      (work) => queue.push(work)
    );
  start();
  expect(offset).toBe(619);
  top = 879;
  queue.shift()?.();
  expect(offset).toBe(998);
  engaged = true;
  top = 1000;
  queue.shift()?.();
  expect(queue).toHaveLength(0);
  expect(offset).toBe(998);
  expect(complete).toBe(false);
  engaged = false;
  start();
  for (let step = 0; step < 12; step += 1) {
    queue.shift()?.();
  }
  expect(complete).toBe(true);
  expect(queue).toHaveLength(0);
});

test("a 12-hour Home window keeps the exact order, safe posts on both sides and their request times", async () => {
  const scope = "personalized:alice:scope:all:en";
  const now = Date.now();
  const items = Array.from({ length: 30 }, (_, i) => external(String(i)));
  const old = external("expired");
  const hidden = { ...external("hidden"), labels: ["porn"] };
  const eligible = [...items, old, hidden];
  for (const post of eligible) {
    receivedAt.set(post, now - 500);
  }
  receivedAt.set(old, now - 12 * 60 * 60 * 1000 - 1);
  const id = `bluesky:${items[15].id}`;
  const order = ["asm:123", ...items.map((item) => `bluesky:${item.id}`)];
  await rememberHomePreview(scope, eligible, items[15].id);
  await rememberHomePosition(scope, id, 68, items.slice(15), [], order);
  await preloadHomePreview();
  const restored = useHomePreview.getState().head?.reading;
  expect(restored?.map((item) => item.id)).toEqual(
    items.map((item) => item.id)
  );
  expect(restored && receivedAt.get(restored[0])).toBe(now - 500);
  expect(positionForHome(scope)).toMatchObject({ id, inset: 68, order });
  expect(JSON.stringify(disk.get("viewed-home-v1-head"))).not.toContain(
    "hidden"
  );
  await clearHomePreview();
});

test("the reduced storage window follows a deep reader and carries only the matching cursor", async () => {
  const { useOfflinePreferences } = await import("@/lib/offline/preferences");
  const { continuationAfter } = await import("./bluesky-feed");
  const scope = "latest:alice:scope:all:en";
  const items = Array.from({ length: 90 }, (_, i) => external(String(i)));
  for (const post of items) {
    receivedAt.set(post, Date.now());
  }
  continuationAfter.set(items[89], { cursor: "after89" });
  useOfflinePreferences.setState({ extended: false });
  try {
    await rememberHomePreview(scope, items, items[80].id);
    await preloadHomePreview();
    const restored = useHomePreview.getState().head?.reading;
    expect(restored?.map((item) => item.id)).toEqual(
      items.slice(-48).map((item) => item.id)
    );
    expect(restored && continuationAfter.get(restored[47])).toEqual({
      cursor: "after89",
    });
    await rememberHomePreview(scope, items, null);
    await preloadHomePreview();
    const head = useHomePreview.getState().head?.reading;
    expect(head?.[47].id).toBe(items[47].id);
    expect(head && continuationAfter.get(head[47])).toBeUndefined();
  } finally {
    useOfflinePreferences.setState({ extended: true });
    await clearHomePreview();
  }
});

test("a late inline story can restore the full saved inset after a shorter opening layout", () => {
  const inset = 521;
  expect(homePositionTarget(150, { y: 8035, height: 161 }, inset)).toBe(8345);
  expect(homePositionTarget(150, { y: 8035, height: 620 }, inset)).toBe(8706);
  expect(homePositionTarget(150, { y: 7960, height: 620 }, inset)).toBe(8631);
  expect(homePositionTarget(72, { y: 0, height: 220 }, -80)).toBe(0);
});
