import { afterAll, beforeEach, expect, mock, test } from "bun:test";

import { Window } from "happy-dom";
import { act, useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";

import type { HnPage, HnStory } from "../lib/hackernews-api";
import { hnCache } from "../lib/hn-cache";

const pageMock =
  mock<
    (params: {
      page?: number;
      search?: string;
      sort?: string;
    }) => Promise<HnPage>
  >();
const bookmarkStatesMock =
  mock<(ids: number[]) => Promise<Record<number, boolean>>>();
const setBookmarkMock =
  mock<(id: number, bookmarked: boolean) => Promise<boolean>>();

mock.module("@/features/auth/lib/auth-client", () => ({
  authClient: { getCookie: () => Promise.resolve("session") },
}));
mock.module("@/lib/lifecycle/telemetry", () => ({
  logWarn: () => {},
}));
mock.module("@/lib/network/api-env", () => ({
  getApiBaseUrl: () => "https://hn.test",
}));
mock.module("../lib/hn-cache-native", () => ({
  hydrateHnCache: () => Promise.resolve(),
}));
mock.module("../lib/hackernews-api", () => ({
  fetchHnBookmarkStates: bookmarkStatesMock,
  fetchHnPage: pageMock,
  setHnBookmark: setBookmarkMock,
}));

const { useHnFeed } = await import("./use-hn-feed");
type HnFeedHookResult = ReturnType<typeof useHnFeed>;

const dom = new Window();
const originals = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({
  IS_REACT_ACT_ENVIRONMENT: true,
  document: dom.document,
  window: dom,
})) {
  originals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, {
    configurable: true,
    value,
    writable: true,
  });
}

afterAll(async () => {
  await dom.happyDOM.close();
  for (const [key, descriptor] of originals) {
    if (descriptor) {
      Object.defineProperty(globalThis, key, descriptor);
    } else {
      Reflect.deleteProperty(globalThis, key);
    }
  }
});

beforeEach(() => {
  hnCache.clear();
  pageMock.mockReset();
  bookmarkStatesMock.mockReset();
  setBookmarkMock.mockReset();
});

function story(id: number): HnStory {
  return {
    by: "ada",
    comments: 1,
    domain: null,
    id,
    score: id,
    time: 1,
    title: `Story ${id}`,
    url: null,
  };
}

let latest: HnFeedHookResult | null = null;
function Probe({
  active = true,
  search = "",
  sort = "score",
  userId = "u1",
}: {
  active?: boolean;
  search?: string;
  sort?: "comments" | "score" | "time";
  userId?: string;
}) {
  const value = useHnFeed({ active, enabled: true, search, sort, userId });
  useLayoutEffect(() => {
    latest = value;
  });
  return null;
}

test("late bookmark states do not overwrite an optimistic toggle", async () => {
  const pendingStates = Promise.withResolvers<Record<number, boolean>>();
  pageMock.mockResolvedValue({
    hasMore: false,
    rateLimited: false,
    stories: [story(1)],
  });
  bookmarkStatesMock.mockReturnValue(pendingStates.promise);
  setBookmarkMock.mockResolvedValue(true);

  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(() => {
      root.render(<Probe />);
    });
    expect(latest?.stories.map((row) => row.id)).toEqual([1]);

    await act(async () => {
      await latest?.toggleBookmark(story(1));
    });
    expect(latest?.bookmarks[1]).toBe(true);

    await act(async () => {
      pendingStates.resolve({ 1: false });
      await pendingStates.promise;
    });
    expect(latest?.bookmarks[1]).toBe(true);
  } finally {
    await act(() => root.unmount());
  }
});

test("retry replays the failed append mode without dropping loaded stories", async () => {
  const calls: number[] = [];
  pageMock.mockImplementation(({ page = 1 }) => {
    calls.push(page);
    if (page === 1) {
      return Promise.resolve({
        hasMore: true,
        rateLimited: false,
        stories: [story(1)],
      });
    }
    if (calls.filter((entry) => entry === 2).length === 1) {
      return Promise.reject(new Error("offline"));
    }
    return Promise.resolve({
      hasMore: false,
      rateLimited: false,
      stories: [story(2)],
    });
  });
  bookmarkStatesMock.mockResolvedValue({});

  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(() => {
      root.render(<Probe />);
    });
    expect(latest?.stories.map((row) => row.id)).toEqual([1]);

    await act(async () => {
      latest?.fetchNext();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(latest?.status).toBe("error");
    expect(latest?.stories.map((row) => row.id)).toEqual([1]);

    await act(async () => {
      latest?.retry();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(latest?.status).toBe("success");
    expect(latest?.stories.map((row) => row.id)).toEqual([1, 2]);
    expect(calls).toEqual([1, 2, 2]);
  } finally {
    await act(() => root.unmount());
  }
});

test("a cancelled bookmark read retries on return to the same stories", async () => {
  const abandoned = Promise.withResolvers<Record<number, boolean>>();
  pageMock.mockResolvedValue({
    hasMore: false,
    rateLimited: false,
    stories: [story(1)],
  });
  bookmarkStatesMock
    .mockReturnValueOnce(abandoned.promise)
    .mockResolvedValue({ 1: true });
  const root = createRoot(document.createElement("div"));
  try {
    await act(() => root.render(<Probe />));
    await act(() => root.render(<Probe active={false} />));
    await act(() => root.render(<Probe />));
    expect(bookmarkStatesMock).toHaveBeenCalledTimes(2);
    expect(latest?.bookmarks[1]).toBe(true);
    await act(async () => {
      abandoned.resolve({ 1: false });
      await abandoned.promise;
    });
    expect(latest?.bookmarks[1]).toBe(true);
    expect(pageMock).toHaveBeenCalledTimes(1);
  } finally {
    await act(() => root.unmount());
  }
});
