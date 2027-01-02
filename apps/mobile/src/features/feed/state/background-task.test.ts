import { expect, mock, test } from "bun:test";

const syncPending = mock(async (_user: string) => {});
mock.module("@/lib/offline/replay", () => ({ syncPending }));
const target = {
  cacheKey: "latest:alice:home",
  userId: "alice",
  variant: "latest",
  network: { profile: "default", scope: "home", locale: "en" },
};
let current = target;
let execute: (() => Promise<number>) | undefined;
let saved: unknown;
const write = mock((_key: string, value: unknown) => {
  saved = value;
  return Promise.resolve();
});
const fetchPage = mock(() => ({ posts: [{ id: "post" }] }));
const registeredTasks: string[] = [];
mock.module("expo", () => ({
  requireOptionalNativeModule: (name: string) =>
    name === "MessageNotifications" ? {} : null,
}));
mock.module("expo-task-manager", () => ({
  defineTask(name: string, executor: () => Promise<number>) {
    registeredTasks.push(name);
    if (name === "asm.home.refresh.v1") {
      execute = executor;
    }
  },
}));
mock.module("expo-background-task", () => ({
  BackgroundTaskResult: { Success: 1, Failed: 2 },
}));
mock.module("expo-secure-store", () => ({
  getItemAsync: () => JSON.stringify(current),
}));
mock.module("react-native", () => ({
  Platform: { OS: "android" },
  AppState: { currentState: "background" },
}));
mock.module("@/features/auth/lib/auth-client", () => ({
  authClient: {
    getCookie: () => "session",
    getSession: () => ({ data: { user: { id: "alice" } } }),
  },
}));
mock.module("@/lib/cache/persistent-file", () => ({
  writeSnapshot: write,
  readSnapshot: () => Promise.resolve(saved),
}));
mock.module("@/lib/installation/install-credentials", () => ({
  loadInstallToken: () => null,
}));
mock.module("@/lib/installation/install-fetch", () => ({
  installFetchInterceptor: () => {},
}));
mock.module("@/lib/network/api-env", () => ({
  getApiBaseUrl: () => "https://example.test",
}));
mock.module("../lib/feed-api", () => ({ fetchFeedPage: fetchPage }));
mock.module("./background-head", () => ({
  HEAD_CACHE: "test",
  installBackgroundScheduler: () => {},
}));
mock.module("expo-router/entry", () => ({}));

test("cold entry registers feed and message tasks without mounting the router", async () => {
  await import("../../../../index");
  expect(registeredTasks.toSorted()).toEqual([
    "asm.home.refresh.v1",
    "asm.message.preview.v1",
  ]);
});

test("background refresh reads without a mutation token only for the active account", async () => {
  await import("../../../../index");
  expect(await execute?.()).toBe(1);
  expect(fetchPage).toHaveBeenCalledTimes(1);
  expect(write).toHaveBeenCalledTimes(1);
  expect(syncPending).toHaveBeenCalledWith("alice", expect.any(Function));
  current = { ...target, userId: "bob" };
  expect(await execute?.()).toBe(1);
  expect(fetchPage).toHaveBeenCalledTimes(1);
  expect(write).toHaveBeenCalledTimes(1);
  expect(syncPending).toHaveBeenCalledTimes(1);
});

test("background refresh fails when no new snapshot can be read back", async () => {
  await import("../../../../index");
  current = target;
  saved = { entries: {} };
  write.mockImplementationOnce(() => Promise.resolve());
  expect(await execute?.()).toBe(2);
  expect(await execute?.()).toBe(1);
});

test("background refresh never persists an explicit item", async () => {
  await import("../../../../index");
  current = target;
  const restricted = { id: "restricted", explicitContent: true };
  fetchPage.mockImplementationOnce(() => ({
    posts: [restricted, { id: "visible" }],
  }));
  expect(await execute?.()).toBe(1);
  expect(JSON.stringify(saved)).not.toContain("restricted");
  expect(JSON.stringify(saved)).toContain("visible");
});
