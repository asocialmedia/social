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
