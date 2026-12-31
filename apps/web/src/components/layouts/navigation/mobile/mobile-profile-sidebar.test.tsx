import { afterEach, expect, mock, test } from "bun:test";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Window } from "happy-dom";
import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";

const viewer = {
  id: "viewer",
  username: "sam",
  displayName: "Sam",
  avatarUrl: "/profile-art/avatars/01-vinyl.webp",
  aura: 3100,
  badges: ["author", "early"],
  createdAt: "2026-08-12",
  _count: { posts: 30, followers: 3, following: 10 },
};

function useTheme() {
  const [theme, setTheme] = useState("light");
  return { resolvedTheme: theme, setTheme };
}
mock.module("@assets/roles/author.webp", () => ({
  default: { src: "/roles/author.webp" },
}));
mock.module("@/communities/actions", () => ({
  communityCreationQuota: mock(),
}));
mock.module("next-themes", () => ({ useTheme }));
mock.module("next/navigation", () => ({
  usePathname: () => "/messages",
  useSearchParams: () => new URLSearchParams({ c: "Mia" }),
}));
mock.module("@/app/(main)/session-provider", () => ({
  useSession: () => ({ user: viewer }),
}));
mock.module("@/components/search/spotlight-provider", () => ({
  useSpotlight: () => ({ openSpotlight: () => {} }),
}));
mock.module("@/components/posts/effects/post-cache-repair", () => ({
  PostCacheRepair: () => null,
}));
const client = new QueryClient();
const originals = new Map<string, PropertyDescriptor | undefined>();
let root: Root | undefined;
let dom: Window | undefined;

// Query notifications and both lazy rails can finish in separate React commits.
async function waitForSidebar(ready: () => boolean) {
  const deadline = performance.now() + 2000;
  while (!ready() && performance.now() < deadline) {
    // oxlint-disable-next-line no-await-in-loop -- Flush one React commit before inspecting the DOM again.
    await act(async () => {
      await Bun.sleep(5);
    });
  }
}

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

test("the mobile avatar reveals account details and actions beside the current page", async () => {
  dom = new Window({ url: "http://localhost:3000/" });
  dom.happyDOM.setViewport({ width: 390, height: 844 });
  const bindings = {
    CustomEvent: dom.CustomEvent,
    Element: dom.Element,
    Event: dom.Event,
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

  const { default: MobileTopBar } = await import("./mobile-top-bar");
  const { useComposerStore } = await import("@/store/composer-store");
  const { MainShell } = await import("../../shell/main-shell");
  client.setQueryDefaults(["user"], { enabled: false });
  client.setQueryData(["unread-notification-count"], { unreadCount: 0 });
  client.setQueryData(["community-joined"], {
    joined: ["photography", "asocialmedia"].map((slug) => ({
      id: slug,
      slug,
      name: slug,
      accentColor: "#eb8223",
    })),
  });
  client.setQueryData(["community-chat-inbox", viewer.id], { communities: [] });
  client.setQueryData(["message-conversations", viewer.id], {
    items: ["Mia", "Leo"].map((name, index) => ({
      conversation: {
        id: name,
        type: "DM",
        members: [
          {
            userId: name,
            user: {
              username: name,
              displayName: name,
              avatarUrl:
                index === 0
                  ? "/profile-art/avatars/02-orbit.webp"
                  : "/profile-art/avatars/03-harajuku.webp",
            },
          },
        ],
      },
      unreadCount: index === 0 ? 2 : 0,
    })),
  });
  client.setQueryData(["bookmark-count"], { totalCount: 12 });
  const app = dom.document.createElement("div");
  dom.document.body.append(app);
  root = createRoot(app as unknown as HTMLElement);
  await act(() =>
    root?.render(
      <QueryClientProvider client={client}>
        <MainShell sidebar={null}>
          <MobileTopBar />
        </MainShell>
      </QueryClientProvider>
    )
  );
  const trigger = app.querySelector(
    'button[aria-label="Open profile menu for sam"]'
  );
  expect(trigger).toBeTruthy();
  await act(() => trigger?.click());
  const drawer = app.querySelector(
    '[data-sidebar-reveal] > [data-sidebar-drawer="left"]'
  );
  expect(trigger?.classList.contains("invisible")).toBe(true);
  expect(drawer?.getAttribute("role")).toBe("dialog");
  const header = drawer?.querySelector("header");
  const pages = drawer?.querySelector('nav[aria-label="Pages"]');
  expect(header?.closest(".overflow-y-auto")).toBeNull();
  expect(pages?.closest(".overflow-y-auto")).toBeTruthy();
  expect(drawer?.querySelector('[aria-label="Loading profile"]')).toBeTruthy();
  const cover = () => drawer?.querySelector('header img[alt=""]');
  expect(cover()?.getAttribute("src")).toStartWith("data:image/svg+xml");
  expect(drawer?.querySelector('a[href="/bookmarks"]')).toBeTruthy();
  await act(() => {
    client.setQueryData(["user", viewer.id], {
      ...viewer,
      bannerUrl: "https://storage.example/banners/viewer/cover.jpg",
    });
  });
  await waitForSidebar(() =>
    Boolean(
      cover()
        ?.getAttribute("src")
        ?.endsWith("/api/users/banner/viewer/image?v=cover.jpg") &&
      drawer?.querySelector('nav a[href="/messages?c=Mia"]') &&
      drawer?.querySelector('nav a[href="/a/photography"]')
    )
  );
  expect(cover()?.getAttribute("src")).toEndWith(
    "/api/users/banner/viewer/image?v=cover.jpg"
  );
  await act(() => {
    cover()?.dispatchEvent(new window.Event("error"));
  });
  expect(cover()?.getAttribute("src")).toStartWith("data:image/svg+xml");
  expect(drawer?.querySelector('[aria-label="Loading profile"]')).toBeNull();
  expect(drawer?.textContent).toContain("@sam");
  expect(drawer?.textContent).toContain("Followers");
  expect(
    drawer?.querySelector('header a[href="/"] img[alt="asocialmedia"]')
  ).toBeTruthy();
  expect(drawer?.querySelector('nav a[href="/sam"]')?.textContent).toBe(
    "Profile"
  );
  expect(
    drawer?.querySelector('section a[href="/sam"]')?.textContent
  ).toContain("Sam+1@sam");
  expect(
    drawer?.querySelector('section [aria-label="Author badge"]')
  ).toBeTruthy();
  expect(drawer?.textContent).toContain("Aura3.1k");
  expect(drawer?.querySelector('section img[alt="User avatar"]')).toBeTruthy();
  expect(drawer?.querySelector('a[href="/sam/followers"]')?.textContent).toBe(
    "3Followers"
  );
  expect(drawer?.querySelector('a[href="/sam/following"]')?.textContent).toBe(
    "10Following"
  );

  expect(drawer?.querySelector('a[href="/bookmarks"]')?.textContent).toContain(
    "12"
  );
  expect(
    Array.from(drawer?.querySelectorAll("nav a") ?? [], (link) =>
      link.getAttribute("href")
    )
  ).toEqual([
    "/sam",
    "/bookmarks",
    "/messages",
    "/messages?c=Mia",
    "/messages?c=Leo",
    "/communities",
    "/a/photography",
    "/a/asocialmedia",
  ]);
  expect(drawer?.querySelector('header a[href="/about"]')).toBeTruthy();
  expect(drawer?.querySelector('section a[href="/settings"]')).toBeTruthy();
  expect(
    drawer?.querySelector('nav [aria-label="Recent chats"]')?.textContent
  ).toContain("Mia");
  expect(drawer?.querySelector("footer button")?.textContent).toBe("Log out");
  expect(
    drawer?.querySelector('header img[src^="data:image/svg+xml"]')
  ).toBeTruthy();
  expect(drawer?.querySelectorAll("nav .pill-nav-active").length).toBe(1);
  expect(
    drawer?.querySelector("nav .pill-nav-active")?.getAttribute("href")
  ).toBe("/messages?c=Mia");
  expect(drawer?.querySelector("nav .btn-3d-surface, nav .well-3d")).toBeNull();
  const toggle = drawer?.querySelector(
    'footer button[aria-label="Switch to dark mode"]'
  );
  expect(toggle?.querySelector(".lucide-moon")).toBeTruthy();
  await act(() => toggle?.click());
  expect(toggle?.getAttribute("aria-label")).toBe("Switch to light mode");
  expect(toggle?.querySelector(".lucide-sun")).toBeTruthy();
  expect(trigger?.getAttribute("aria-expanded")).toBe("true");
  await act(() => toggle?.click());
  expect(toggle?.getAttribute("aria-label")).toBe("Switch to dark mode");
  await act(() =>
    drawer?.querySelector('button[aria-label="Close profile menu"]')?.click()
  );
  expect(trigger?.getAttribute("aria-expanded")).toBe("false");
  expect(trigger?.classList.contains("invisible")).toBe(false);
  await act(() => trigger?.click());
  expect(trigger?.getAttribute("aria-expanded")).toBe("true");
  const createPost = app.querySelector("[data-sidebar-drawer] button.btn-3d");
  expect(createPost?.textContent).toBe("Create Post");
  const composeIcon = createPost?.querySelector('svg[aria-hidden="true"]');
  expect(composeIcon).toBeTruthy();
  expect(composeIcon?.classList.contains("hidden")).toBe(false);
  expect(useComposerStore.getState().isOpen).toBe(false);
  await act(() => createPost?.click());
  await waitForSidebar(() => useComposerStore.getState().isOpen);
  expect(trigger?.getAttribute("aria-expanded")).toBe("false");
  expect(useComposerStore.getState().isOpen).toBe(true);
  useComposerStore.getState().closeComposer();
  await act(() => trigger?.click());
  await act(() => dom?.happyDOM.setViewport({ width: 900, height: 700 }));
  expect(trigger?.getAttribute("aria-expanded")).toBe("false");
  expect(trigger?.classList.contains("invisible")).toBe(false);
});
