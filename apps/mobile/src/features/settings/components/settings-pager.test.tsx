import { afterAll, beforeEach, expect, mock, test } from "bun:test";

import { Window } from "happy-dom";
import { act } from "react";
import type { ReactNode } from "react";
import { createRoot } from "react-dom/client";

const dom = new Window();
const originals = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({
  IS_REACT_ACT_ENVIRONMENT: true,
  document: dom.document,
  window: dom,
})) {
  originals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, { configurable: true, value });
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

const setPage = mock();
const setPageWithoutAnimation = mock();
let onPageScrollStateChanged:
  | ((event: { nativeEvent: { pageScrollState: string } }) => void)
  | undefined;
let onPageSelected:
  | ((event: { nativeEvent: { position: number } }) => void)
  | undefined;

mock.module("react-native", () => ({
  Platform: { OS: "android" },
  StyleSheet: { create: (styles: unknown) => styles },
  View: ({
    accessibilityElementsHidden,
    children,
    importantForAccessibility,
    pointerEvents,
  }: {
    accessibilityElementsHidden?: boolean;
    children?: ReactNode;
    importantForAccessibility?: string;
    pointerEvents?: string;
  }) => (
    <div
      data-a11y-hidden={String(accessibilityElementsHidden)}
      data-important={importantForAccessibility}
      data-pointer={pointerEvents}
    >
      {children}
    </div>
  ),
}));

mock.module("react-native-reanimated", () => ({
  useReducedMotion: () => false,
}));

mock.module("@/features/feed/components/feed-pager", () => ({
  FeedPager: () => null,
}));

mock.module("@expo/ui/community/pager-view", () => ({
  default: ({
    children,
    onPageScrollStateChanged: scrollChanged,
    onPageSelected: selected,
    ref,
  }: {
    children: ReactNode;
    onPageScrollStateChanged: typeof onPageScrollStateChanged;
    onPageSelected: typeof onPageSelected;
    ref?: { current: unknown };
  }) => {
    onPageScrollStateChanged = scrollChanged;
    onPageSelected = selected;
    if (ref) {
      ref.current = { setPage, setPageWithoutAnimation };
    }
    return <section>{children}</section>;
  },
}));

const { SettingsPager } = await import("./settings-pager");

beforeEach(() => {
  setPage.mockClear();
  setPageWithoutAnimation.mockClear();
  onPageScrollStateChanged = undefined;
  onPageSelected = undefined;
});

test("Android SettingsPager mounts only the active tab initially, warms neighbors on drag, and retains visited tabs", async () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  const onIndexChange = mock();
  const render = (activeIndex: number) =>
    act(() =>
      root.render(
        <SettingsPager activeIndex={activeIndex} onIndexChange={onIndexChange}>
          <span data-tab="0">Profile</span>
          <span data-tab="1">Account</span>
          <span data-tab="2">Privacy</span>
          <span data-tab="3">Security</span>
        </SettingsPager>
      )
    );
  try {
    await render(0);
    expect(host.querySelector('[data-tab="0"]')).not.toBeNull();
    expect(host.querySelector('[data-tab="1"]')).toBeNull();
    expect(host.querySelector('[data-tab="2"]')).toBeNull();
    expect(host.querySelector('[data-tab="3"]')).toBeNull();

    const pages = host.querySelectorAll<HTMLElement>("section > div");
    expect(pages[0]?.dataset.pointer).toBe("auto");
    expect(pages[1]?.dataset.pointer).toBe("none");
    expect(pages[1]?.dataset.a11yHidden).toBe("true");
    expect(pages[1]?.dataset.important).toBe("no-hide-descendants");

    // Dragging warms immediate neighbor (1) without interrupting the live drag.
    await act(() => {
      onPageScrollStateChanged?.({
        nativeEvent: { pageScrollState: "dragging" },
      });
    });
    expect(host.querySelector('[data-tab="1"]')).not.toBeNull();
    expect(host.querySelector('[data-tab="3"]')).toBeNull();

    // Changing activeIndex during an active drag does not call setPage over the finger.
    await render(3);
    expect(setPage).not.toHaveBeenCalled();
    expect(host.querySelector('[data-tab="3"]')).not.toBeNull();
    // Previously visited tab 0 stays mounted to preserve unsaved form state.
    expect(host.querySelector('[data-tab="0"]')).not.toBeNull();

    // Idle clears dragging and allows subsequent programmatic tab jumps.
    await act(() => {
      onPageScrollStateChanged?.({ nativeEvent: { pageScrollState: "idle" } });
    });
    await render(2);
    expect(setPage).toHaveBeenCalledWith(2);

    // Out-of-range activeIndex is clamped to the last tab.
    await render(99);
    expect(setPage).toHaveBeenLastCalledWith(3);
  } finally {
    await act(() => root.unmount());
  }
});

test("SettingsPager ignores a late selection from an interrupted programmatic transition", async () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  const onIndexChange = mock();
  const render = (activeIndex: number) =>
    act(() =>
      root.render(
        <SettingsPager activeIndex={activeIndex} onIndexChange={onIndexChange}>
          <span data-tab="0">Profile</span>
          <span data-tab="1">Account</span>
          <span data-tab="2">Privacy</span>
          <span data-tab="3">Security</span>
        </SettingsPager>
      )
    );
  try {
    await render(0);
    await render(2);
    expect(setPage).toHaveBeenCalledWith(2);

    // A late page-selected event for tab 1 while tab 2 is still pending is ignored.
    await act(() => {
      onPageSelected?.({ nativeEvent: { position: 1 } });
    });
    expect(onIndexChange).not.toHaveBeenCalled();

    // Reaching the pending target commits and clears pendingIndex.
    await act(() => {
      onPageSelected?.({ nativeEvent: { position: 2 } });
    });
    expect(onIndexChange).toHaveBeenCalledWith(2);
  } finally {
    await act(() => root.unmount());
  }
});

test("SettingsPager handles empty children cleanly", async () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(() =>
      root.render(
        <SettingsPager activeIndex={0} onIndexChange={mock()}>
          {[]}
        </SettingsPager>
      )
    );
    expect(host.innerHTML).toBe("");
  } finally {
    await act(() => root.unmount());
  }
});
