import { expect, mock, test } from "bun:test";

import {
  defaultNetworkPreferences,
  networkPreferenceScope,
} from "@asm/protocols/discovery";
import { worldBrowseParams } from "@asm/ui/lib/world-feed-client";
import type { WorldPage } from "@asm/ui/lib/world-stories";

const settings = { preferences: defaultNetworkPreferences(), revision: 3 };
const stored = { muted: ["nasa" as const], pinned: ["bbc" as const] };
const secureRead = mock(() => Promise.resolve(JSON.stringify(stored)));
mock.module("expo-secure-store", () => ({ getItemAsync: secureRead }));
mock.module("@/lib/network/api-env", () => ({
  getApiBaseUrl: () => "https://example.test",
}));
mock.module("@/features/auth/lib/auth-client", () => ({
  authClient: { getCookie: () => Promise.resolve("cookie") },
}));
mock.module("@/features/network/state/use-network-settings", () => ({
  useNetworkStore: {
    getState: () => ({ entries: { viewer: { settings } }, generation: 42 }),
  },
  GUEST_NETWORK_SETTINGS: settings,
  refreshNetworkSettings: mock(() => {}),
}));
mock.module("@/features/feed/lib/feed-events", () => ({
  subscribeFeedEvents: mock(() => {}),
}));
mock.module("@/lib/offline/logout", () => ({
  registerViewerCache: mock(() => {}),
}));
mock.module("@/lib/offline/use-reconnect", () => ({
  useReconnect: mock(() => {}),
}));
const response = Promise.withResolvers<WorldPage>();
const fetchWorld = mock(
  (_options: object, _params: string) => response.promise
);
mock.module("./world-api", () => ({ fetchWorld }));
const { feedCache, nextWorldCursor, warmWorld, worldBrowseKey } =
  await import("./use-world-pages");
test("native press and remount use the restored outlet preferences and same generation-scoped cache", async () => {
  const scope = `${networkPreferenceScope(settings)}:42`;
  const params = worldBrowseParams(stored);
  const key = worldBrowseKey("viewer", scope, params);
  const first = warmWorld("viewer");
  const second = warmWorld("viewer");
  await Bun.sleep(0);
  const page = { stories: [], opens: {}, total: 0, nextCursor: null };
  const mounted = feedCache.load(key, () => fetchWorld({}, params));
  expect(secureRead).toHaveBeenCalledTimes(1);
  expect(fetchWorld).toHaveBeenCalledTimes(1);
  expect(fetchWorld.mock.calls[0][1]).toBe(params);
  expect(fetchWorld.mock.calls[0][1]).toContain("edition=2");
  response.resolve(page);
  await Promise.all([first, second, mounted]);
  await warmWorld("viewer");
  expect(feedCache.read(key).data).toBe(page);
  expect(
    feedCache.read(worldBrowseKey("viewer", "other", params)).data
  ).toBeNull();
  expect(
    feedCache.read(
      worldBrowseKey(
        "viewer",
        scope,
        worldBrowseParams(stored, { sort: "Latest" })
      )
    ).data
  ).toBeNull();
  expect(fetchWorld).toHaveBeenCalledTimes(1);
  feedCache.clear();
});

test("nextWorldCursor stops pagination on repeated or empty cursors", () => {
  expect(nextWorldCursor("cursor-1", "cursor-1")).toBeNull();
  expect(nextWorldCursor("cursor-1", null)).toBeNull();
  expect(nextWorldCursor("cursor-1", "")).toBeNull();
  expect(nextWorldCursor("cursor-1", "cursor-2")).toBe("cursor-2");
});
