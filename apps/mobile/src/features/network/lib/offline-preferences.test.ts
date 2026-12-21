import { expect, mock, test } from "bun:test";

import { defaultNetworkPreferences } from "@asm/protocols/discovery";

let raw: string | null = null;
mock.module("expo-secure-store", () => ({
  deleteItemAsync: () => {
    raw = null;
  },
  setItemAsync: (_key: string, data: string) => {
    raw = data;
  },
  getItemAsync: () => raw,
}));
mock.module("@/lib/network/api-env", () => ({
  getApiBaseUrl: () => "https://asm.test",
}));
mock.module("@/lib/network/auth-headers", () => ({
  withAuthHeaders: () => ({}),
}));
mock.module("@/features/auth/lib/auth-client", () => ({ authClient: {} }));
const {
  offlineRequestPolicy,
  saveOfflinePolicy,
  readOfflinePolicy,
  restoreOfflinePolicy,
} = await import("./offline-preferences");
const settings = {
  preferences: defaultNetworkPreferences(),
  revision: 7,
  persona: {
    avoidedTopics: [],
    learnedInterests: ["private"],
    relatedInterests: [],
    signalCount: 4,
  },
  catalog: ["not needed"],
};

test("offline policy restores only recent confirmed settings for the same viewer", async () => {
  const now = Date.now();
  await saveOfflinePolicy("one", settings, now);
  expect(await readOfflinePolicy("one")).toEqual({
    preferences: settings.preferences,
    revision: 7,
  });
  expect(raw).not.toContain("private");
  expect(raw).not.toContain("catalog");
  expect(await readOfflinePolicy("two")).toBeUndefined();
  expect(await readOfflinePolicy("guest")).toBeUndefined();
  expect(restoreOfflinePolicy(raw, "one", now - 1)).toBeUndefined();
  expect(restoreOfflinePolicy(raw, "one", now + 86_400_000)).toBeUndefined();
  expect(restoreOfflinePolicy("{", "one", now)).toBeUndefined();
  expect(restoreOfflinePolicy("{}", "one", now)).toBeUndefined();
  await Promise.all([
    saveOfflinePolicy("one", settings, now),
    saveOfflinePolicy(),
  ]);
  expect(await readOfflinePolicy("one")).toBeUndefined();
});

const disconnected = () => Promise.resolve({ isConnected: false });
test("Expo transport errors require a disconnected network and never override HTTP rejection", async () => {
  const { NetworkRequestError } = await import("./network-api");
  await saveOfflinePolicy("one", settings, Date.now());
  const failure = new Error("fetch failed: host unavailable");
  const restored = await offlineRequestPolicy("one", failure, disconnected);
  expect(restored?.revision).toBe(7);
  expect(
    await offlineRequestPolicy("one", failure, () =>
      Promise.resolve({ isConnected: true })
    )
  ).toBeUndefined();
  expect(
    await offlineRequestPolicy(
      "one",
      new NetworkRequestError("Unauthorized", 401),
      disconnected
    )
  ).toBeUndefined();
  expect(
    await offlineRequestPolicy("one", failure, () =>
      Promise.reject(new Error("unknown"))
    )
  ).toBeUndefined();
});

test("offline snapshots never restore permission for mature media", async () => {
  await saveOfflinePolicy(
    "viewer",
    {
      ...settings,
      preferences: {
        ...settings.preferences,
        adultEligible: true,
        showExplicitContent: true,
      },
    },
    Date.now()
  );
  const restored = await readOfflinePolicy("viewer");
  expect(restored?.preferences.showExplicitContent).toBe(false);
});
