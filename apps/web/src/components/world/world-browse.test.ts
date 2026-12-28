import { expect, mock, test } from "bun:test";

import {
  defaultNetworkPreferences,
  networkPreferenceScope,
} from "@asm/protocols/discovery";
import {
  checkWorldCursor,
  worldBrowseParams,
} from "@asm/ui/lib/world-feed-client";
import { WorldOrderChangedError } from "@asm/ui/lib/world-stories";
import { InfiniteQueryObserver, QueryClient } from "@tanstack/react-query";

const get = mock((_path: string) =>
  Promise.resolve(Response.json({ stories: [], nextCursor: null }))
);
mock.module("@/lib/ky", () => ({ default: { get } }));
const { warmWorld, worldBrowseOptions } = await import("./world-browse");

const prefs = { muted: [], pinned: [] };
const settings = { preferences: defaultNetworkPreferences(), revision: 7 };
const scope = networkPreferenceScope(settings);

test("navigation warm, mount and revisit share a single exact viewer read and retain all loaded pages", async () => {
  const client = new QueryClient();
  const options = worldBrowseOptions("alex", scope, worldBrowseParams(prefs));
  const response = Promise.withResolvers<Response>();
  get.mockImplementationOnce(() => response.promise);
  try {
    warmWorld(client, "alex");
    expect(get).not.toHaveBeenCalled();
    client.setQueryData(["network-settings", "alex"], settings);
    warmWorld(client, "alex");
    warmWorld(client, "alex");
    const screen = client.fetchInfiniteQuery(options);
    expect(get).toHaveBeenCalledTimes(1);
    expect(get.mock.calls[0][0]).toContain("edition=2");
    const first = { stories: [{ key: "first" }], nextCursor: "window.1" };
    response.resolve(Response.json(first));
    await screen;
    const observer = new InfiniteQueryObserver(client, options);
    const unsubscribe = observer.subscribe(() => {});
    get.mockImplementationOnce(() =>
      Promise.resolve(
        Response.json({ stories: [{ key: "second" }], nextCursor: null })
      )
    );
    await observer.fetchNextPage();
    unsubscribe();
    expect(get).toHaveBeenCalledTimes(2);
    expect(get.mock.calls[1][0]).toContain("cursor=window.1");
    await client.invalidateQueries({
      queryKey: options.queryKey,
      refetchType: "none",
    });
    const revisit = new InfiniteQueryObserver(client, options);
    const unmount = revisit.subscribe(() => {});
    expect(revisit.getCurrentResult().data?.pages).toHaveLength(2);
    expect(revisit.getCurrentResult().isFetching).toBe(false);
    expect(get).toHaveBeenCalledTimes(2);
    unmount();
    for (const key of [
      worldBrowseOptions("alex", "new-profile", worldBrowseParams(prefs)),
      worldBrowseOptions("sam", scope, worldBrowseParams(prefs)),
      worldBrowseOptions(
        "alex",
        scope,
        worldBrowseParams(prefs, { sort: "Latest" })
      ),
      worldBrowseOptions(
        "alex",
        scope,
        worldBrowseParams({ pinned: [], muted: ["bbc"] })
      ),
    ]) {
      expect(client.getQueryData(key.queryKey)).toBeUndefined();
    }
  } finally {
    client.clear();
  }
});

test("outlet prefs and search text normalize to one key and different scopes never append out of order", () => {
  const a = worldBrowseParams(
    { pinned: ["bbc", "nasa", "toi"], muted: ["toi", "guardian"] },
    { query: "  Moon   Rockets " }
  );
  const b = worldBrowseParams(
    { pinned: ["nasa", "bbc"], muted: ["guardian", "toi"] },
    { query: "moon rockets" }
  );
  expect(a).toBe(b);
  expect(new URLSearchParams(a).get("pinned")).not.toContain("toi");
  expect(() => checkWorldCursor("a.10", "a.20")).not.toThrow();
  expect(() => checkWorldCursor("a.10", null)).not.toThrow();
  expect(() => checkWorldCursor("a.10", "a.10")).toThrow();
  expect(() => checkWorldCursor("a.10", "a.1")).toThrow();
  expect(() => checkWorldCursor("a.10", "b.20")).toThrow();
});

test.each(["changed.10", null])(
  "a 410 replacement head (%s) can only replace an expired World order on refresh",
  async (nextCursor) => {
    const client = new QueryClient();
    const options = worldBrowseOptions("alex", scope, worldBrowseParams(prefs));
    const first = { stories: [{ key: "original" }], nextCursor: "window.10" };
    const replacement = { stories: [{ key: "new" }], nextCursor };
    get.mockImplementationOnce(() => Promise.resolve(Response.json(first)));
    await client.fetchInfiniteQuery(options);
    const observer = new InfiniteQueryObserver(client, options);
    const unsubscribe = observer.subscribe(() => {});
    try {
      get.mockImplementationOnce(() =>
        Promise.resolve(new Response(null, { status: 410 }))
      );
      get.mockImplementationOnce(() =>
        Promise.resolve(Response.json(replacement))
      );
      const expired = await observer.fetchNextPage();
      expect(expired.isFetchNextPageError).toBe(true);
      expect(expired.error).toBeInstanceOf(WorldOrderChangedError);
      expect(expired.data?.pages).toEqual([first]);
      expect(expired.data?.pageParams).toEqual([""]);
      get.mockImplementationOnce(() =>
        Promise.resolve(Response.json(replacement))
      );
      const refreshed = await observer.refetch();
      expect(refreshed.isSuccess).toBe(true);
      expect(refreshed.data?.pages).toEqual([replacement]);
      expect(refreshed.hasNextPage).toBe(nextCursor !== null);
    } finally {
      unsubscribe();
      client.clear();
    }
  }
);
