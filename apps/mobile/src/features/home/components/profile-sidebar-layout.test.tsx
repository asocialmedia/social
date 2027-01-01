import { afterAll, expect, mock, test } from "bun:test";

import { Window } from "happy-dom";
import { act, useContext, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { createRoot } from "react-dom/client";

import { SidebarMotionContext } from "@/components/surface/sidebar-motion";
import { THEMES } from "@/theme/theme";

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

let viewer = "first";
let focused = true;
let finish: () => void;
const start = mock();
const stop = mock();
const prepare = mock(() => viewer);
interface SurfaceStyle {
  opacity?: number;
  borderWidth?: number;
  borderColor?: string;
  borderRadius?: number;
}
function Surface({
  children,
  importantForAccessibility,
  pointerEvents,
  renderToHardwareTextureAndroid,
  style,
}: {
  children?: ReactNode;
  importantForAccessibility?: string;
  pointerEvents?: string;
  renderToHardwareTextureAndroid?: boolean;
  style?: SurfaceStyle | SurfaceStyle[];
}) {
  const styles = Array.isArray(style) ? style : [style];
  const border = styles.find((entry) => entry?.borderWidth);
  const radius = styles.find((entry) => entry?.borderRadius !== undefined);
  return (
    <div
      data-opacity={
        styles.find((entry) => entry?.opacity !== undefined)?.opacity
      }
      data-border={border?.borderColor}
      data-width={border?.borderWidth}
      data-radius={radius?.borderRadius}
      data-cached={renderToHardwareTextureAndroid}
      data-accessibility={importantForAccessibility}
      data-pointer-events={pointerEvents}
    >
      {children}
    </div>
  );
}
mock.module("react-native", () => ({
  View: Surface,
  Pressable: Surface,
  Platform: { OS: "android", select: () => ({}) },
  Keyboard: { dismiss: mock() },
  Dimensions: { get: () => ({ width: 390 }) },
  StyleSheet: {
    absoluteFill: {},
    hairlineWidth: 0.5,
    create: (styles: unknown) => styles,
  },
  useWindowDimensions: () => ({ width: 390 }),
}));
mock.module("expo-router", () => ({
  useIsFocused: () => focused,
  useFocusEffect: mock(),
}));
mock.module("@/features/auth/state/session", () => ({
  useSessionContext: () => ({ user: { id: viewer } }),
}));
let isDark = true;
mock.module("@/theme", () => ({
  useAppTheme: () => ({ isDark, theme: isDark ? THEMES.dark : THEMES.light }),
}));
const haptic = mock();
mock.module("@/lib/interaction/haptics", () => ({ haptic }));
interface PanEvent {
  translationX: number;
  velocityX: number;
}
type PanCallback = (event: PanEvent, success: boolean) => void;
let pager: Record<string, PanCallback>;
function createPan() {
  const callbacks: Record<string, PanCallback> = {};
  const pan = new Proxy(callbacks, {
    get: (_, key: string) => (handler: PanCallback) => {
      if (key.startsWith("on")) {
        callbacks[key] = handler;
      }
      if (key === "onEnd") {
        pager = callbacks;
      }
      return pan;
    },
  });
  return pan;
}
mock.module("react-native-gesture-handler", () => ({
  Gesture: { Pan: createPan },
  GestureDetector: Surface,
}));
function useSharedValue(initial: unknown) {
  // oxlint-disable-next-line react/hook-use-state -- Match the stable mutable object returned by Reanimated.
  const [shared] = useState(() => {
    let value = initial;
    return {
      get: () => value,
      set: (next: unknown) => {
        value = next;
      },
    };
  });
  return shared;
}
mock.module("react-native-reanimated", () => ({
  default: { View: Surface },
  Easing: { bezier: mock() },
  useAnimatedStyle: (read: () => SurfaceStyle) => read(),
  useReducedMotion: () => false,
  useSharedValue,
  cancelAnimation: mock(),
  withSpring: (target: number) => target,
  withTiming: (
    target: number,
    options: unknown,
    done: (finished: boolean) => void
  ) => {
    finish = () => done(true);
    return target;
  },
}));
mock.module("react-native-worklets", () => ({
  scheduleOnRN: <T,>(update: (value: T) => void, value: T) => update(value),
}));
mock.module("./user-profile-popup", () => ({
  UserProfilePopup({ onClose }: { onClose: () => void }) {
    const account = useMemo(prepare, []);
    const moving = useContext(SidebarMotionContext);
    useEffect(() => {
      start();
      return () => {
        stop();
      };
    }, []);
    return (
      <button type="button" name="close" data-moving={moving} onClick={onClose}>
        {account}
      </button>
    );
  },
}));
const { ProfileSidebarContext, profileScreenLayout } =
  await import("./profile-sidebar-layout");

const { FeedPager } = await import("@/features/feed/components/feed-pager");

function Header() {
  const show = useContext(ProfileSidebarContext);
  return (
    <button type="button" name="open" onClick={show ?? undefined}>
      Open
    </button>
  );
}

test("Android home reuses one drawer, keeps both themed edges and releases the feed texture after motion", async () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  const render = (name: string) =>
    act(() =>
      root.render(
        profileScreenLayout({ children: <Header />, route: { name } })
      )
    );
  const layers = () => host.querySelectorAll('[data-cached="true"]').length;
  try {
    await render("world");
    expect(prepare).not.toHaveBeenCalled();
    await render("index");
    expect(prepare).toHaveBeenCalledTimes(1);
    expect(start).toHaveBeenCalledTimes(1);
    expect(layers()).toBe(0);
    const avatar = host.querySelector<HTMLButtonElement>('button[name="open"]');
    const hiddenDrawer = () =>
      host.querySelector(
        '[data-pointer-events="none"][data-accessibility="no-hide-descendants"]'
      )?.textContent;
    const drawerOpacity = () =>
      host
        .querySelector<HTMLButtonElement>('button[name="close"]')
        ?.closest<HTMLElement>("[data-opacity]")?.dataset.opacity;
    expect(drawerOpacity()).toBe("0");
    expect(hiddenDrawer()).toBe("first");
    const moving = () => host.querySelector('[data-moving="true"]') !== null;
    const cycle = async (mode: "dark" | "light") => {
      isDark = mode === "dark";
      const theme = THEMES[mode];
      expect(host.querySelector("[data-border]")).toBeNull();
      await act(() => avatar?.click());
      expect(layers()).toBe(1);
      expect(moving()).toBe(true);
      await act(() => finish());
      expect(layers()).toBe(0);
      expect(moving()).toBe(false);
      expect(drawerOpacity()).toBe("1");
      const edge = host.querySelector<HTMLElement>(
        `[data-border="${theme.cardBorder}"]`
      );
      expect(edge?.dataset.width).toBe("0.5");
      const lip = edge?.querySelector<HTMLElement>(
        `[data-border="${theme.cardInnerLip}"]`
      );
      expect(lip?.dataset.pointerEvents).toBe("none");
      expect(Number(lip?.dataset.radius)).toBe(
        Number(edge?.dataset.radius) - 0.5
      );
      await act(() =>
        host.querySelector<HTMLButtonElement>('button[name="close"]')?.click()
      );
      expect(layers()).toBe(1);
      expect(moving()).toBe(true);
      await act(() => finish());
      expect(layers()).toBe(0);
      expect(moving()).toBe(false);
      expect(drawerOpacity()).toBe("0");
      expect(hiddenDrawer()).toBe("first");
    };
    await cycle("dark");
    await cycle("light");
    expect(start).toHaveBeenCalledTimes(1);
    expect(stop).not.toHaveBeenCalled();
    expect(prepare).toHaveBeenCalledTimes(1);
    expect(haptic).not.toHaveBeenCalled();
    viewer = "second";
    await render("index");
    expect(host.textContent).not.toContain("first");
    expect(host.textContent).toContain("second");
    focused = false;
    await render("index");
    expect(host.textContent).toBe("Open");
    expect(stop).toHaveBeenCalledTimes(2);
  } finally {
    isDark = true;
    await act(() => root.unmount());
  }
});

async function swipe(translationX: number, success = true, velocityX = 0) {
  const event = { translationX, velocityX };
  await act(() => {
    pager.onStart(event, true);
    pager.onUpdate(event, true);
  });
  await act(() => {
    pager.onEnd(event, success);
    pager.onFinalize(event, success);
  });
  await act(() => finish());
}

test("the first feed page hands only committed rightward drags to the profile menu", async () => {
  focused = true;
  const host = document.createElement("div");
  const root = createRoot(host);
  const change = mock();
  const render = (enabled: boolean) =>
    act(() =>
      root.render(
        profileScreenLayout({
          route: { name: "index" },
          children: (
            <FeedPager
              activeIndex={0}
              revealSidebar={enabled}
              onIndexChange={change}
            >
              <div>For You</div>
              <div>Latest</div>
            </FeedPager>
          ),
        })
      )
    );
  try {
    await render(false);
    await swipe(100);
    expect(change).toHaveBeenLastCalledWith(0);
    await render(true);
    await swipe(-100);
    expect(change).toHaveBeenLastCalledWith(1);
    await swipe(100);
    expect(change).toHaveBeenLastCalledWith(0);
    change.mockClear();
    await swipe(15);
    await swipe(100, false);
    await swipe(100, true, -700);
    expect(haptic).not.toHaveBeenCalled();
    expect(host.querySelector('[data-cached="true"]')).toBeNull();
    await swipe(100);
    expect(haptic).toHaveBeenCalledTimes(1);
    expect(haptic).toHaveBeenCalledWith("drawer");
    expect(change).not.toHaveBeenCalled();
    expect(
      host.querySelector(
        '[data-accessibility="auto"][data-pointer-events="auto"]'
      )?.textContent
    ).toBe(viewer);
  } finally {
    await act(() => root.unmount());
  }
});
