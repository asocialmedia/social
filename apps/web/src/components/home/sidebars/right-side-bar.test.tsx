import { afterEach, expect, mock, test } from "bun:test";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Window } from "happy-dom";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";

import { trendingFeedQueryKey } from "@/lib/recommendations/trending-query";

mock.module("@assets/asm.png", () => ({
  default: { src: "/asm.png", width: 58, height: 44 },
}));
const viewer = { id: "viewer", username: "sam" };
mock.module("next/navigation", () => ({
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({}),
}));
mock.module("@/app/(main)/session-provider", () => ({
  useSession: () => ({ user: viewer }),
}));
mock.module("@/lib/auth/session-context", () => ({
  useSession: () => ({ user: viewer }),
}));
mock.module("@/hooks/auth/use-require-auth", () => ({
  useRequireAuth: () => ({ isLoggedIn: true, user: viewer }),
}));
mock.module("@/hooks/users/user-mutations", () => ({
  useFollowUserMutation: () => ({}),
  useUnfollowUserMutation: () => ({}),
}));
mock.module("@/hooks/feed/use-network-settings", () => ({
  useNetworkSettings: () => ({
    ready: true,
    settings: {
      preferences: {
        profiles: [{ id: "home", name: "Home", interests: [] }],
        activeProfileId: "home",
      },
      persona: { signalCount: 0 },
    },
  }),
}));
mock.module("@/lib/posts/network-content-policy", () => ({
  networkPostAllowed: () => true,
}));
mock.module("@/components/search/spotlight-provider", () => ({
  useSpotlight: () => ({ openSpotlight: mock() }),
}));
mock.module("@/components/posts/effects/post-cache-repair", () => ({
  PostCacheRepair: () => null,
}));
const client = new QueryClient();
const originals = new Map<string, PropertyDescriptor | undefined>();
let root: Root | undefined;
let dom: Window | undefined;

afterEach(async () => {
  if (root) {
    await act(() => root?.unmount());
  }
  await act(async () => {
    await dom?.happyDOM.close();
  });
  for (const [key, descriptor] of originals) {
    if (descriptor) {
      Object.defineProperty(globalThis, key, descriptor);
    } else {
      Reflect.deleteProperty(globalThis, key);
    }
  }
  originals.clear();
  client.clear();
  root = undefined;
  dom = undefined;
});

function setupMobileWindow() {
  dom = new Window({ url: "http://localhost:3000/" });
  dom.happyDOM.setViewport({ width: 390, height: 844 });
  const bindings = {
    CustomEvent: dom.CustomEvent,
    Element: dom.Element,
    Event: dom.Event,
    ResizeObserver: dom.ResizeObserver,
    DocumentFragment: dom.DocumentFragment,
    HTMLButtonElement: dom.HTMLButtonElement,
    HTMLElement: dom.HTMLElement,
    HTMLInputElement: dom.HTMLInputElement,
    IS_REACT_ACT_ENVIRONMENT: true,
    MutationObserver: dom.MutationObserver,
    Node: dom.Node,
    NodeFilter: dom.NodeFilter,
    cancelAnimationFrame: dom.cancelAnimationFrame.bind(dom),
    document: dom.document,
    getComputedStyle: dom.getComputedStyle.bind(dom),
    navigator: dom.navigator,
    requestAnimationFrame: dom.requestAnimationFrame.bind(dom),
    window: dom,
  };
  for (const [key, value] of Object.entries(bindings)) {
    originals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, {
      configurable: true,
      value,
      writable: true,
    });
  }

  return dom;
}

test("home puts feed tuning and the desktop cards in a mobile drawer and restores the wide control", async () => {
  const browser = setupMobileWindow();
  const { HomeSidebarControl } = await import("./right-side-bar");
  const { MainShell } = await import("@/components/layouts/shell/main-shell");
  const { useFeedSourceStore } = await import("@/store/feed-source-store");
  const key = trendingFeedQueryKey(viewer.id);
  client.setQueryData([...key, "asm"], {
    items: [
      { type: "hashtag", hashtag: "#photography", count: 128 },
      { type: "hashtag", hashtag: "#opensource", count: 86 },
    ],
    topAura: [
      {
        type: "aura",
        userId: "ivy",
        username: "ivy",
        displayName: "Ivy Chen",
        avatarUrl: "/profile-art/avatars/01-vinyl.webp",
        aura: 3150,
      },
    ],
    unavailable: [],
  });
  client.setQueryData([...key, "bluesky"], {
    items: [
      {
        type: "bluesky_topic",
        source: "bluesky",
        topic: "bluesky",
        displayName: "Night photography",
        description: "Trending on Bluesky",
      },
    ],
    topAura: [],
    unavailable: [],
  });
  client.setQueryData(
    ["discovery-suggestions", viewer.id, "active", undefined],
    {
      profileId: "home",
      accounts: [
        {
          source: "asm",
          id: "mia",
          handle: "mia",
          displayName: "Mia Rose",
          avatarUrl: "/profile-art/avatars/02-orbit.webp",
          reason: "Shares your interest in photography",
          href: "/mia",
          following: false,
        },
      ],
    }
  );
  client.setQueryData(["post-history", viewer.id], {
    posts: [
      {
        id: "post0012",
        content: "The last light over the mountains.",
        createdAt: new Date(Date.now() - 120_000).toISOString(),
        user: { username: "leo", displayName: "Leo Park" },
        _count: { comments: 8, vote: 25 },
        viewCount: 136,
        aura: 25,
        attachments: [],
      },
    ],
  });
  const app = browser.document.createElement("div");
  browser.document.body.append(app);
  root = createRoot(app as unknown as HTMLElement);
  await act(() =>
    root?.render(
      <QueryClientProvider client={client}>
        <MainShell sidebar={null}>
          <HomeSidebarControl following />
        </MainShell>
      </QueryClientProvider>
    )
  );
  const trigger = app.querySelector('button[aria-label="Home sidebar"]');
  expect(trigger?.classList.contains("icon-btn-inset")).toBe(true);
  expect(app.querySelector('button[aria-label^="Feed settings"]')).toBeNull();
  await act(() => trigger?.click());
  expect(
    app.querySelector(
      '[data-sidebar-drawer] button[aria-label="Search on asocialmedia"]'
    )
  ).toBeNull();
  await act(() =>
    app
      .querySelector('[data-sidebar-drawer] button[aria-label="Close"]')
      ?.click()
  );
  expect(trigger?.getAttribute("aria-expanded")).toBe("false");
  await act(() => trigger?.click());
  const drawer = app.querySelector(
    '[data-sidebar-reveal] > [data-sidebar-drawer="right"]'
  );
  expect(drawer?.getAttribute("role")).toBe("dialog");
  expect(drawer?.textContent).toContain("Feed tuning");
  for (const text of [
    "Trending",
    "#photography",
    "Top Aura",
    "Ivy Chen",
    "Who to follow",
    "Mia Rose",
    "Recents",
    "The last light",
    "Privacy",
  ]) {
    expect(drawer?.textContent).toContain(text);
  }
  await act(() =>
    drawer?.querySelector('button[aria-label^="Feed settings"]')?.click()
  );
  const tuning = drawer?.querySelector('button[aria-label^="Feed settings"]');
  expect(tuning?.getAttribute("aria-expanded")).toBe("true");
  const overlay = browser.document.querySelector(
    '[role="dialog"][aria-label="Feed tuning"]'
  );
  expect(overlay?.textContent).toContain("Following shows");
  expect(overlay?.textContent).toContain("Recommendation profile");
  expect(drawer?.contains(overlay)).toBe(false);
  expect(overlay?.className).toContain("var(--radix-popover-trigger-width)");
  const bluesky = [...browser.document.querySelectorAll("button")].find(
    (button) => button.textContent?.includes("Public AT Protocol discovery")
  );
  await act(() => bluesky?.click());
  expect(useFeedSourceStore.getState().source).toBe("bluesky");
  expect(trigger?.getAttribute("aria-expanded")).toBe("true");
  await act(() => browser.happyDOM.setViewport({ width: 1440, height: 900 }));
  expect(app.querySelector("[data-sidebar-drawer]")).toBeNull();
  expect(
    app.querySelector('button[aria-label="Feed settings, source: bluesky"]')
  ).toBeTruthy();
});

test("Bookmarks opens a category from the drawer and keeps search in the page header", async () => {
  const browser = setupMobileWindow();
  const { BookmarksDrawer } =
    await import("@/components/bookmarks/bookmarks-sidebar");
  const select = mock();
  const host = browser.document.createElement("div");
  host.dataset.sidebarReveal = "";
  const app = browser.document.createElement("div");
  app.dataset.sidebarPage = "";
  host.append(app);
  browser.document.body.append(host);
  root = createRoot(app as unknown as HTMLElement);
  await act(() =>
    root?.render(
      <QueryClientProvider client={client}>
        <BookmarksDrawer
          host={host as unknown as HTMLDivElement}
          activeTab="posts"
          postBookmarkCount={9}
          gustBookmarkCount={2}
          hnBookmarkCount={1}
          lemmyBookmarkCount={3}
          onSelect={select}
        />
      </QueryClientProvider>
    )
  );
  const trigger = app.querySelector(
    'button[aria-label="Bookmark stats and history"]'
  );
  expect(trigger?.classList.contains("icon-btn-inset")).toBe(true);
  await act(() => trigger?.click());
  const drawer = host.querySelector('[data-sidebar-drawer="right"]');
  expect(drawer?.textContent).toMatch(
    /Your Bookmarks.*15 saved.*Fleets.*Gusts.*Lemmy.*3.*World.*Recents.*Privacy/
  );
  expect(
    drawer?.querySelector('[aria-label="Search on asocialmedia"]')
  ).toBeNull();
  expect(drawer?.querySelector('[aria-current="true"]')?.textContent).toContain(
    "Fleets"
  );
  const world = [...host.querySelectorAll("[data-sidebar-drawer] button")].find(
    (button) => button.textContent?.includes("World")
  );
  await act(() => world?.click());
  expect(select).toHaveBeenCalledWith("world");
  expect(trigger?.getAttribute("aria-expanded")).toBe("false");
});
