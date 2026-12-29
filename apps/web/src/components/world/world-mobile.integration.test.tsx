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
  useSearchParams: () => new URLSearchParams(),
}));
mock.module("@/app/(main)/session-provider", () => ({
  useSession: () => ({ user: null }),
}));
mock.module("@/components/layouts/navigation/mobile/mobile-top-bar", () => ({
  default: () => <header>Mobile header</header>,
}));
mock.module("@/components/layouts/navigation/mobile/mobile-bottom-nav", () => ({
  default: () => <nav aria-label="Primary" />,
}));
mock.module("@/components/layouts/feed/feed-scrollbar", () => ({
  FeedScrollbar: () => null,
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
  OutletMark: () => null,
  WorldCard: () => null,
}));
mock.module("@/components/world/world-browse", () => ({
  worldBrowseOptions: () => ({ queryKey: ["world"] }),
}));
mock.module("@/components/world/use-world-updates", () => ({
  useWorldUpdates: () => ({ fresh: [] }),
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

test("World mobile keeps search beside categories and opens tuning inside the right drawer", async () => {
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
    expect(host.querySelector("header")?.textContent).toBe("Mobile header");
    expect(host.querySelector('[aria-label^="Sort World by"]')).toBeNull();
    const search = '[aria-label="Toggle World search"]';
    expect(host.querySelector(search)?.classList.contains("icon-btn-3d")).toBe(
      true
    );
    await click(search);
    expect(
      host.querySelector('input[aria-label="Search World"]')
    ).not.toBeNull();
    await click(search);
    await click('button[aria-label="World sidebar"]');
    const drawer = host.querySelector('[data-sidebar-drawer="right"]');
    expect(drawer?.textContent).toContain("World Stats");
    expect(drawer?.textContent).toContain("All Sources");
    expect(host.querySelectorAll('[aria-label="Primary"]').length).toBe(1);
    await click('[role="dialog"] button[aria-expanded=false]');
    expect(drawer?.textContent).toContain("Tune outlets");
    const latest = [
      ...host.querySelectorAll<HTMLButtonElement>(
        '[role="dialog"] button[aria-pressed]'
      ),
    ].find((el) => el.textContent?.includes("Latest"));
    await act(() => latest?.click());
    expect(latest?.getAttribute("aria-pressed")).toBe("true");
    await click('section[aria-label="Feed tuning"] button[aria-expanded]');
    await click('button[aria-label^="Pin "]');
    expect(getPrefsSnapshot().pinned).toHaveLength(1);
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
