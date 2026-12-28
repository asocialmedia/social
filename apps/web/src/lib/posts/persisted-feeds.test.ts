import { expect, test } from "bun:test";

import {
  QueryClient,
  dehydrate,
  hydrate,
  InfiniteQueryObserver,
} from "@tanstack/react-query";

import { applyAuraToCaches } from "./cache-sync";
import { FEED_QUERY_BEHAVIOR } from "./feed-cache";
import {
  shouldPersistFeed,
  FEED_SNAPSHOT_AGE,
  restoredFeedIds,
  restoreFeedSnapshot,
  serializeFeedSnapshot,
} from "./persisted-feeds";

function query(queryKey: readonly unknown[], age = 0) {
  return {
    queryKey,
    state: { dataUpdatedAt: Date.now() - age, status: "success" },
  };
}

test("persists only feeds belonging to the current viewer", () => {
  expect(
    shouldPersistFeed(query(["post-feed", "for-you", "alice"]), "alice")
  ).toBe(true);
  expect(
    shouldPersistFeed(query(["post-feed", "for-you", "bob"]), "alice")
  ).toBe(false);
  expect(
    shouldPersistFeed(
      query(["bluesky-discovery", "latest", "alice", "en"]),
      "alice"
    )
  ).toBe(true);
  expect(
    shouldPersistFeed(
      query(["bluesky-discovery", "latest", "guest", "en"]),
      "alice"
    )
  ).toBe(false);
  expect(shouldPersistFeed(query(["messages", "alice"]), "alice")).toBe(false);
});

test("does not restore expired discovery continuations or failed queries", () => {
  expect(
    shouldPersistFeed(
      query(["bluesky-discovery", "latest", "alice"], FEED_SNAPSHOT_AGE + 1),
      "alice"
    )
  ).toBe(false);
  expect(
    shouldPersistFeed(
      {
        ...query(["post-feed", "latest", "alice"]),
        state: { dataUpdatedAt: Date.now(), status: "error" },
      },
      "alice"
    )
  ).toBe(false);
});

test("a days-old home feed renders during refresh and reads only the head", async () => {
  const source = new QueryClient();
  const target = new QueryClient();
  const key = ["post-feed", "latest", "alice"];
  const updatedAt = Date.now() - 3 * 86_400_000;
  const oldPost = { id: "cached", createdAt: new Date(1234) };
  source.setQueryData(
    key,
    {
      pages: [
        { posts: [oldPost], nextCursor: "expired" },
        { posts: [], nextCursor: "older" },
      ],
      pageParams: [null, "expired"],
    },
    { updatedAt }
  );
  source.setQueryData(
    ["network-settings", "alice"],
    { revision: 4 },
    { updatedAt }
  );
  source.setQueryData(["post-feed", "latest", "bob"], { posts: [] });
  source.setQueryData(["messages", "alice"], { secret: true });
  source.setQueryData(["post-feed", "bookmarks", "alice"], { posts: [] });
  source.setQueryData(
    ["post-feed", "following", "alice"],
    { posts: [] },
    { updatedAt: 1 }
  );
  const serialized = serializeFeedSnapshot({
    buster: "test",
    timestamp: Date.now(),
    clientState: dehydrate(source),
  });
  const saved = restoreFeedSnapshot(serialized, "alice");
  hydrate(target, saved.clientState);
  expect(target.getQueryCache().getAll()).toHaveLength(2);
  expect(target.getQueryData(["network-settings", "alice"])).toEqual({
    revision: 4,
  });
  const pending = Promise.withResolvers<{
    posts: (typeof oldPost)[];
    nextCursor: string | null;
  }>();
  const calls: (string | null)[] = [];
  const observer = new InfiniteQueryObserver(target, {
    queryKey: key,
    initialPageParam: null as string | null,
    staleTime: Infinity,
    queryFn: ({ pageParam }) => {
      calls.push(pageParam);
      return pending.promise;
    },
    getNextPageParam: (page) => page.nextCursor,
  });
  const unsubscribe = observer.subscribe(() => {});
  try {
    expect(calls).toEqual([null]);
    expect(observer.getCurrentResult().data?.pages[0]?.posts).toEqual([
      oldPost,
    ]);
    const restored = observer.getCurrentResult().data?.pages[0]?.posts ?? [];
    expect([...restoredFeedIds(restored)]).toEqual(["cached"]);
    expect(restoredFeedIds([oldPost]).size).toBe(0);
    expect(observer.getCurrentResult().hasNextPage).toBe(false);
    pending.resolve({
      posts: [{ ...oldPost, id: "fresh" }],
      nextCursor: "new",
    });
    await observer.refetch({ cancelRefetch: false });
    expect(observer.getCurrentResult().data?.pages[0]?.posts[0]?.id).toBe(
      "fresh"
    );
    expect(calls).toEqual([null]);
  } finally {
    unsubscribe();
    target.clear();
    source.clear();
  }
});

test("a restored Trending tab replaces its stripped cursor even after local updates mark it fresh", async () => {
  const source = new QueryClient();
  const client = new QueryClient();
  const key = ["bluesky-discovery", "trending", "alice"];
  const initial = { level: 0, cursor: null };
  const expired = { level: 0, cursor: "expired" };
  const next = { level: 0, cursor: "next" };
  source.setQueryData(
    key,
    {
      pages: [
        { items: [{ id: "old" }], cursor: "expired", nextPosition: expired },
        { items: [], cursor: null, nextPosition: null },
      ],
      pageParams: [initial, expired],
    },
    { updatedAt: Date.now() - 3_600_000 }
  );
  const snapshot = serializeFeedSnapshot({
    buster: "test",
    timestamp: Date.now(),
    clientState: dehydrate(source),
  });
  hydrate(client, restoreFeedSnapshot(snapshot, "alice").clientState);
  const original = client.getQueryState(key);
  applyAuraToCaches(client, "unrelated", 10, 1);
  expect(client.getQueryState(key)?.dataUpdatedAt).toBe(
    original?.dataUpdatedAt
  );
  expect(client.getQueryState(key)?.isInvalidated).toBe(true);
  // A genuine local edit also clears the query's invalidation flag.
  client.setQueryData<{ pages: object[] }>(
    key,
    (data) =>
      data && {
        ...data,
        pages: data.pages.map((page) => ({
          ...page,
          items: [{ id: "edited" }],
        })),
      }
  );
  expect(client.getQueryState(key)?.isInvalidated).toBe(false);
  const calls: (string | null)[] = [];
  const observer = new InfiniteQueryObserver(client, {
    ...FEED_QUERY_BEHAVIOR,
    queryKey: key,
    initialPageParam: initial as { level: number; cursor: string | null },
    queryFn: ({ pageParam }) => {
      calls.push(pageParam.cursor);
      return Promise.resolve({
        items: [{ id: pageParam.cursor ?? "fresh" }],
        cursor: pageParam.cursor ? null : "next",
        nextPosition: pageParam.cursor ? null : next,
      });
    },
    getNextPageParam: (page) => page.nextPosition,
  });
  const unsubscribe = observer.subscribe(() => {});
  try {
    expect(calls).toEqual([null]);
    await observer.refetch({ cancelRefetch: false });
    expect(observer.getCurrentResult().hasNextPage).toBe(true);
    await observer.fetchNextPage();
    expect(calls).toEqual([null, "next"]);
    expect(observer.getCurrentResult().hasNextPage).toBe(false);
    expect(observer.getCurrentResult().isStale).toBe(false);
  } finally {
    unsubscribe();
    source.clear();
    client.clear();
  }
});

test("a recently rewritten legacy preview is revalidated but a genuine terminal page stays fresh", () => {
  const source = new QueryClient();
  const key = ["bluesky-discovery", "trending", "alice"];
  const terminal = { items: [], cursor: null, nextPosition: null };
  for (const legacy of [true, false]) {
    source.setQueryData(key, {
      pages: [legacy ? { ...terminal, nextCursor: null } : terminal],
      pageParams: [null],
    });
    const restored = restoreFeedSnapshot(
      serializeFeedSnapshot({
        buster: "test",
        timestamp: Date.now(),
        clientState: dehydrate(source),
      }),
      "alice"
    );
    const [{ state }] = restored.clientState.queries;
    expect(state.isInvalidated).toBe(legacy);
    expect(FEED_QUERY_BEHAVIOR.staleTime({ state })).toBe(
      legacy ? 0 : Infinity
    );
  }
  source.clear();
});

test("mixed snapshots keep the Bluesky preview and refresh ephemeral Mastodon rows on restore", () => {
  const client = new QueryClient();
  const key = ["bluesky-discovery", "trending", "alice"];
  client.setQueryData(key, {
    pages: [
      {
        items: [
          { id: "at://preview", source: "bluesky" },
          { id: "do-not-cache", source: "mastodon" },
        ],
        cursor: "position",
      },
    ],
    pageParams: [null],
  });
  const text = serializeFeedSnapshot({
    buster: "test",
    timestamp: Date.now(),
    clientState: dehydrate(client),
  });
  expect(text).not.toContain("do-not-cache");
  expect(text).toContain("at://preview");
  expect(
    restoreFeedSnapshot(text, "alice").clientState.queries[0].state
      .isInvalidated
  ).toBe(true);
  client.clear();
});
