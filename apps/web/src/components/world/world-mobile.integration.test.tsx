import { afterAll, expect, mock, test } from "bun:test";

import { Window } from "happy-dom";
import { act } from "react";

import { getPrefsSnapshot } from "./outlet-prefs";

const dom = new Window({
  url: "http://localhost/world",
  width: 390,
  height: 840,
});
const original = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({
  document: dom.document,
  window: dom,
  Element: dom.Element,
  HTMLElement: dom.HTMLElement,
  Node: dom.Node,
  NodeFilter: dom.NodeFilter,
  MutationObserver: dom.MutationObserver,
  CustomEvent: dom.CustomEvent,
  Event: dom.Event,
  HTMLInputElement: dom.HTMLInputElement,
  ResizeObserver: dom.ResizeObserver,
  SVGElement: dom.SVGElement,
  getComputedStyle: dom.getComputedStyle.bind(dom),
  navigator: dom.navigator,
  requestAnimationFrame: dom.requestAnimationFrame.bind(dom),
  cancelAnimationFrame: dom.cancelAnimationFrame.bind(dom),
  IS_REACT_ACT_ENVIRONMENT: true,
})) {
  original.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, {
    value,
    configurable: true,
    writable: true,
  });
}
afterAll(async () => {
  await dom.happyDOM.close();
  for (const [key, descriptor] of original) {
    if (descriptor) {
      Object.defineProperty(globalThis, key, descriptor);
    } else {
      Reflect.deleteProperty(globalThis, key);
    }
  }
});

mock.module("next/navigation", () => ({
  usePathname: () => "/world",
  useSearchParams: () => new URLSearchParams(),
}));
mock.module("@/app/(main)/session-provider", () => ({
  useSession: () => ({ user: null }),
}));
mock.module(
  "@/components/layouts/navigation/mobile/mobile-profile-sidebar",
  () => ({
    MobileProfileSidebar: () => null,
  })
);
mock.module("@/components/layouts/user/user-avatar", () => ({
  default: () => null,
}));
mock.module("@/components/search/spotlight-provider", () => ({
  useSpotlight: () => ({
    openSpotlight: () => {
      throw new Error("World must use its own search");
    },
  }),
}));
mock.module("@/hooks/notifications/use-unread-notification-count", () => ({
  useUnreadNotificationCount: () => ({}),
}));
mock.module("@/components/layouts/navigation/mobile/mobile-bottom-nav", () => ({
  default: () => <nav aria-label="Primary" />,
}));
mock.module("@/components/layouts/feed/infinite-scroll-container", () => ({
  default: () => null,
}));
mock.module("@/components/layouts/skeletons/feed-view-skeleton", () => ({
  default: () => null,
}));
mock.module("@/components/posts/views/post-history-card", () => ({
  default: () => null,
}));
mock.module("@/components/world/world-card", () => ({
  OutletMark: ({ source }: { source: string }) => <span data-outlet={source} />,
  WorldCard: () => null,
}));
mock.module("@/components/world/world-browse", () => ({
  worldBrowseOptions: () => ({ queryKey: ["world"] }),
}));
let fresh: { source: string }[] = [];
const accept = mock(() => {
  fresh = [];
});
const refresh = mock(async () => {});
mock.module("@/components/world/use-world-updates", () => ({
  useWorldUpdates: () => ({ fresh, accept, refresh }),
}));
mock.module("@/components/world/bookmarks", () => ({
  useWorldBookmarkKeys: () => ({}),
}));
mock.module("@/hooks/posts/use-hn-bookmark-states", () => ({
  useHnBookmarkStates: () => ({}),
}));
mock.module("@/hooks/feed/use-network-settings", () => ({
  useNetworkSettings: () => ({ ready: true }),
}));
mock.module("@tanstack/react-query", () => ({
  useInfiniteQuery: () => ({
    data: { pages: [{ stories: [], total: 0 }] },
    dataUpdatedAt: 1,
  }),
}));

const { createRoot } = await import("react-dom/client");
const { default: ClientWorld } =
  await import("@/app/(main)/world/client-world");

test("World mobile has one header search for guests and separate World sorting in the drawer", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const click = async (query: string) => {
    const target = host.querySelector<HTMLButtonElement>(query);
    expect(target).not.toBeNull();
    await act(() => target?.click());
  };
  try {
    await act(() => root.render(<ClientWorld />));
    expect(host.querySelector('a[href="/login"]')).not.toBeNull();
    expect(host.querySelector('[aria-label^="Sort World by"]')).toBeNull();
    const search = '[aria-label="Toggle World search"]';
    const [headerSearch, tabletSearch] = host.querySelectorAll(search);
    expect(headerSearch?.closest(".md\\:hidden")).not.toBeNull();
    expect(tabletSearch?.classList.contains("hidden")).toBe(true);
    expect(tabletSearch?.classList.contains("md:grid")).toBe(true);
    expect(
      host
        .querySelector('[aria-label="World categories"]')
        ?.parentElement?.parentElement?.classList.contains("border-b")
    ).toBe(true);
    await click(search);
    expect(
      host.querySelector('input[aria-label="Search World"]')
    ).not.toBeNull();
    expect(headerSearch?.getAttribute("aria-expanded")).toBe("true");
    await click(search);
    expect(host.querySelector('input[aria-label="Search World"]')).toBeNull();
    await click('button[aria-label="World sidebar"]');
    const drawer = host.querySelector('[data-sidebar-drawer="right"]');
    expect(drawer?.textContent).toContain("World Stats");
    expect(drawer?.textContent).toContain("All Sources");
    expect(drawer?.textContent).not.toContain("Feed tuning");
    expect(drawer?.textContent).toContain("Sort World");
    expect(host.querySelectorAll('[aria-label="Primary"]').length).toBe(1);
    const cards = drawer?.querySelector("section");
    const trigger = 'button[aria-label^="Sort World by"]';
    await click(trigger);
    const overlay = document.querySelector(
      '[role="dialog"][aria-label="Sort World"]'
    );
    expect(overlay?.textContent).toContain("Tune outlets");
    expect(drawer?.contains(overlay)).toBe(false);
    expect(drawer?.querySelector("section")).toBe(cards);
    expect(drawer?.textContent).toContain("All Sources");
    const latest = [
      ...(overlay?.querySelectorAll<HTMLButtonElement>(
        "button[aria-pressed]"
      ) ?? []),
    ].find((el) => el.textContent?.includes("Latest"));
    await act(() => latest?.click());
    expect(latest?.getAttribute("aria-pressed")).toBe("true");
    await act(() =>
      overlay
        ?.querySelector<HTMLButtonElement>("button[aria-expanded]")
        ?.click()
    );
    await act(() =>
      overlay
        ?.querySelector<HTMLButtonElement>('button[aria-label^="Pin "]')
        ?.click()
    );
    expect(getPrefsSnapshot().pinned).toHaveLength(1);
    await click(trigger);
    expect(
      document.querySelector('[role="dialog"][aria-label="Sort World"]')
    ).toBeNull();
    expect(drawer?.querySelector("section")).toBe(cards);
    await click('button[aria-label="Close sidebar"]');
    expect(host.querySelector('[role="dialog"][data-state="open"]')).toBeNull();
  } finally {
    await act(() => root.unmount());
  }
});

test("World reserves the right edge for its sidebar while central swipes change categories", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(() => root.render(<ClientWorld />));
    const page = host.querySelector<HTMLElement>("[data-sidebar-reveal]");
    const feed = host.querySelector<HTMLElement>(".touch-pan-y");
    if (!page || !feed) {
      throw new Error("Missing World feed");
    }
    const screen = () => new dom.DOMRect(0, 0, 390, 840);
    page.getBoundingClientRect = screen;
    feed.getBoundingClientRect = screen;
    const touch = (type: string, clientX: number) => {
      const point = { clientX, clientY: 340, target: feed };
      return act(() => {
        feed.dispatchEvent(
          Object.assign(new Event(type, { bubbles: true, cancelable: true }), {
            touches: [point],
            changedTouches: [point],
          })
        );
      });
    };
    const swipe = async (x: number) => {
      await touch("touchstart", x);
      await touch("touchmove", x - 140);
      await touch("touchend", x - 140);
    };
    const category = () =>
      host.querySelector('[role="tab"][aria-selected=true]')?.textContent;
    expect(category()).toBe("All");
    await swipe(208);
    expect(category()).not.toBe("All");
    const current = category();
    expect(host.querySelector('[role="dialog"]')).toBeNull();
    await swipe(375);
    expect(host.querySelector('[data-sidebar-drawer="right"]')).not.toBeNull();
    expect(category()).toBe(current);
  } finally {
    await act(() => root.unmount());
  }
});

test("World previews distinct publishers, returns to the top and refreshes only on a deliberate pull", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    fresh = ["bbc", "bbc", "nasa", "verge", "toi"].map((source) => ({
      source,
    }));
    await act(() => root.render(<ClientWorld />));
    const feed = host.querySelector<HTMLElement>(".touch-pan-y");
    const button = host.querySelector<HTMLButtonElement>(
      '[aria-label="Show 5 new stories"]'
    );
    if (!feed || !button) {
      throw new Error("Missing World update");
    }
    expect(
      Array.from(
        button.querySelectorAll<HTMLElement>("[data-outlet]"),
        (mark) => mark.dataset.outlet
      )
    ).toEqual(["bbc", "nasa", "verge"]);
    const scroll = mock();
    feed.scrollTo = scroll;
    await act(() => button.click());
    expect(accept).toHaveBeenCalledTimes(1);
    expect(scroll).toHaveBeenCalledWith({ top: 0 });
    fresh = [{ source: "bbc" }];
    await act(() => root.render(<ClientWorld />));
    expect(host.textContent).toContain("1 new story");
    const touch = async (type: string, y: number) => {
      const point = { clientX: 100, clientY: y, target: feed };
      await act(() => {
        feed.dispatchEvent(
          Object.assign(new Event(type, { bubbles: true, cancelable: true }), {
            touches: [point],
            changedTouches: [point],
          })
        );
      });
    };
    await touch("touchstart", 110);
    await touch("touchmove", 124);
    await touch("touchmove", 179);
    expect(host.textContent).toContain("Pull to refresh");
    await touch("touchend", 179);
    expect(refresh).not.toHaveBeenCalled();
    await touch("touchstart", 110);
    await touch("touchmove", 125);
    await touch("touchmove", 340);
    expect(host.textContent).toContain("Release to refresh");
    await touch("touchend", 340);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(host.textContent).not.toContain("Release to refresh");
  } finally {
    fresh = [];
    await act(() => root.unmount());
  }
});
