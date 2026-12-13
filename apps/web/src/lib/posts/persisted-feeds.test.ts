import { expect, test } from "bun:test";

import {
  QueryClient,
  dehydrate,
  hydrate,
  InfiniteQueryObserver,
} from "@tanstack/react-query";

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
