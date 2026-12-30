import { beforeEach, describe, expect, test } from "bun:test";

import type { StateStorage } from "zustand/middleware";

import {
  createTabMemoryStore,
  isTabValue,
  HOME_TABS,
  resolveExploreTab,
  resolveExploreDiscoveryTab,
  resolveGustResumeTab,
  resolveHomeTab,
  resolveProfileTab,
  TAB_MEMORY_TTL_MS,
} from "./tab-store";

function memoryStorage(): StateStorage & { backing: Map<string, string> } {
  const backing = new Map<string, string>();
  return {
    backing,
    getItem: (name: string) => backing.get(name) ?? null,
    removeItem: (name: string) => {
      backing.delete(name);
    },
    setItem: (name: string, value: string) => {
      backing.set(name, value);
    },
  };
}

describe("isTabValue", () => {
  test("validates membership", () => {
    expect(isTabValue(HOME_TABS, "latest")).toBe(true);
    expect(isTabValue(HOME_TABS, "nope")).toBe(false);
    expect(isTabValue(HOME_TABS, null)).toBe(false);
  });
});

describe("resolveHomeTab", () => {
  test("param wins, then memory, then default", () => {
    expect(resolveHomeTab("trending", true, null, true)).toBe("trending");
    expect(
      resolveHomeTab(
        null,
        true,
        { updatedAt: Date.now(), value: "latest" },
        true
      )
    ).toBe("latest");
    expect(resolveHomeTab(null, true, null, true)).toBe("personalized");
    expect(resolveHomeTab(null, false, null, true)).toBe("latest");
  });

  test("ignores memory before hydration and stale memory", () => {
    const stored = { updatedAt: Date.now(), value: "latest" as const };
    expect(resolveHomeTab(null, true, stored, false)).toBe("personalized");
    expect(
      resolveHomeTab(
        null,
        true,
        { updatedAt: Date.now() - TAB_MEMORY_TTL_MS - 1, value: "latest" },
        true
      )
    ).toBe("personalized");
  });

  test("keeps the account-only tabs resolvable so their prompt can be shown", () => {
    // The content is gated (FeedList renders a sign-in prompt), not the tab:
    // returning Latest here would make tapping "For you"/"Following" a no-op
    // the guest cannot explain. A fresh guest still defaults to Latest.
    expect(resolveHomeTab("personalized", false, null, true)).toBe(
      "personalized"
    );
    expect(resolveHomeTab("following", false, null, true)).toBe("following");
    expect(resolveHomeTab(null, false, null, true)).toBe("latest");
  });
});

describe("resolveExploreTab", () => {
  test("guests fall back when memory is auth-gated", () => {
    expect(
      resolveExploreTab(
        null,
        false,
        { updatedAt: Date.now(), value: "for-you" },
        true
      )
    ).toBe("trending");
    expect(
      resolveExploreTab(
        null,
        false,
        { updatedAt: Date.now(), value: "gusts" },
        true
      )
    ).toBe("gusts");
  });
});

describe("resolveProfileTab", () => {
  test("defaults to posts and gates guests", () => {
    expect(resolveProfileTab(null, true, true)).toBe("posts");
    expect(
      resolveProfileTab(
        { updatedAt: Date.now(), value: "responses" },
        false,
        true
      )
    ).toBe("posts");
    expect(
      resolveProfileTab({ updatedAt: Date.now(), value: "media" }, false, true)
    ).toBe("media");
  });
});

describe("tab memory store", () => {
  let storage: ReturnType<typeof memoryStorage>;

  beforeEach(() => {
    storage = memoryStorage();
  });

  test("remembers and prunes the home tab", () => {
    const store = createTabMemoryStore(storage);
    expect(store.getState().home).toBeNull();
    store.getState().setHomeTab("trending");
    expect(store.getState().home?.value).toBe("trending");
    store.getState().resetTabMemory();
    expect(store.getState().home).toBeNull();
  });

  test("remembers per-user home and gust tabs", () => {
    const store = createTabMemoryStore(storage);
    store.getState().setHomeTab("trending", "user-1");
    store.getState().setGustTab("user-1", "latest");
    expect(store.getState().homeByUserId["user-1"]?.value).toBe("trending");
    expect(store.getState().gustByUserId["user-1"]?.value).toBe("latest");
    store.getState().clearResumeTabs("user-1");
    expect(store.getState().homeByUserId["user-1"]).toBeUndefined();
    expect(store.getState().gustByUserId["user-1"]).toBeUndefined();
  });

  test("resolves the remembered gust tab per user", () => {
    expect(
      resolveGustResumeTab(
        null,
        true,
        { updatedAt: Date.now(), value: "latest" },
        true
      )
    ).toBe("latest");
    expect(resolveGustResumeTab(null, false, null, true)).toBe("latest");
  });

  test("sanitizes hostile persisted payloads", async () => {
    storage.backing.set(
      "asm-tab-memory",
      JSON.stringify({
        state: {
          explore: null,
          home: { updatedAt: Date.now(), value: "hacked" },
          profileByUserId: { u1: { updatedAt: "soon", value: "posts" } },
        },
        version: 1,
      })
    );
    const store = createTabMemoryStore(storage);
    await store.persist.rehydrate();
    expect(store.getState().home).toBeNull();
    expect(store.getState().profileByUserId).toEqual({});
  });

  test("rehydrates a valid payload", async () => {
    storage.backing.set(
      "asm-tab-memory",
      JSON.stringify({
        state: {
          explore: null,
          home: { updatedAt: Date.now(), value: "following" },
          profileByUserId: {},
        },
        version: 1,
      })
    );
    const store = createTabMemoryStore(storage);
    await store.persist.rehydrate();
    expect(store.getState().home?.value).toBe("following");
  });
});

describe("Explore discovery selection memory", () => {
  test("visiting Gusts and People preserves the selected discovery feed across restart", async () => {
    const storage = memoryStorage();
    const store = createTabMemoryStore(storage);
    store.getState().setExploreTab("trending");
    store.getState().setExploreTab("gusts");
    store.getState().setExploreTab("people");
    const restored = createTabMemoryStore(storage);
    await restored.persist.rehydrate();
    expect(restored.getState().explore?.value).toBe("people");
    expect(
      resolveExploreDiscoveryTab(
        "people",
        true,
        restored.getState().exploreDiscovery,
        true
      )
    ).toBe("trending");
  });
  test("swiping away from a direct Trending link preserves that feed", () => {
    const store = createTabMemoryStore(memoryStorage());
    store.getState().setExploreTab("for-you");
    const discovery = resolveExploreDiscoveryTab(
      "trending",
      true,
      store.getState().exploreDiscovery,
      true
    );
    store.getState().setExploreTab("gusts", discovery);
    expect(store.getState().exploreDiscovery?.value).toBe("trending");
  });
  test("old persisted Trending selections become the discovery choice", async () => {
    const storage = memoryStorage();
    storage.backing.set(
      "asm-tab-memory",
      JSON.stringify({
        state: { explore: { updatedAt: Date.now(), value: "trending" } },
        version: 2,
      })
    );
    const store = createTabMemoryStore(storage);
    await store.persist.rehydrate();
    expect(store.getState().exploreDiscovery?.value).toBe("trending");
  });
  test("explicit discovery links win over memory and expired choices fall back", () => {
    expect(
      resolveExploreDiscoveryTab(
        "for-you",
        true,
        { updatedAt: Date.now(), value: "trending" },
        true
      )
    ).toBe("for-you");
    expect(resolveExploreDiscoveryTab("gusts", false, null, true)).toBe(
      "trending"
    );
    expect(
      resolveExploreDiscoveryTab(
        "people",
        true,
        { updatedAt: Date.now() - TAB_MEMORY_TTL_MS - 1, value: "trending" },
        true
      )
    ).toBe("for-you");
  });
});
