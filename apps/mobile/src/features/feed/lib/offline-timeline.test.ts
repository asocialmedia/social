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
