import { expect, mock, test } from "bun:test";

mock.module("@/features/network/lib/network-api", () => ({
  NetworkRequestError: class NetworkRequestError extends Error {
    name = "NetworkRequestError";
    status = 500;
    retryAfter: number | null = null;
  },
  networkRequest: mock(() => Promise.resolve({})),
}));
mock.module("@/features/network/state/use-network-settings", () => ({
  useNetworkSettings: mock(() => ({
    ready: true,
    scope: "all",
    settings: { preferences: {}, topicScope: null },
    viewer: "viewer",
  })),
}));
const registeredCleanups: (() => void)[] = [];
mock.module("@/lib/offline/logout", () => ({
  registerViewerCache: (cleanup: () => void) => {
    registeredCleanups.push(cleanup);
  },
}));

const { searchCacheKey, shouldCacheSearchState } =
  await import("./use-network-search");

test("searchCacheKey isolates Explore external-only results from mixed Spotlight results", () => {
  const exploreKey = searchCacheKey({
    externalOnly: true,
    kind: "post",
    scope: "default",
    source: "all",
    trimmed: "cats",
    viewer: "viewer-1",
  });
  const spotlightKey = searchCacheKey({
    externalOnly: false,
    kind: "post",
    scope: "default",
    source: "all",
    trimmed: "cats",
    viewer: "viewer-1",
  });
  expect(exploreKey).not.toBe(spotlightKey);
});

test("shouldCacheSearchState refuses loading, error, and partial-error states", () => {
  expect(
    shouldCacheSearchState({
      asmError: null,
      asmLoading: false,
      remoteError: null,
      remoteLoading: false,
    })
  ).toBe(true);
  expect(
    shouldCacheSearchState({
      asmError: null,
      asmLoading: true,
      remoteError: null,
      remoteLoading: false,
    })
  ).toBe(false);
  expect(
    shouldCacheSearchState({
      asmError: null,
      asmLoading: false,
      remoteError: null,
      remoteLoading: true,
    })
  ).toBe(false);
  expect(
    shouldCacheSearchState({
      asmError: "Search busy",
      asmLoading: false,
      remoteError: null,
      remoteLoading: false,
    })
  ).toBe(false);
  expect(
    shouldCacheSearchState({
      asmError: null,
      asmLoading: false,
      remoteError: "Some Bluesky posts are unavailable.",
      remoteLoading: false,
    })
  ).toBe(false);
});

test("useNetworkSearch registers a logout cache cleanup", () => {
  expect(registeredCleanups.length).toBe(1);
});
