import { afterAll, beforeEach, expect, mock, test } from "bun:test";

import { Window } from "happy-dom";
import { act } from "react";
import type { ReactNode } from "react";
import { createRoot } from "react-dom/client";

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

let focused = true;
let pathname = "/";
let signedIn = true;
let reduceMotion = false;
let lastTimingDuration = -1;
let finishAnimation: (() => void) | null = null;
const headerListeners = new Set<(hidden: boolean) => void>();
const haptic = mock();
const push = mock();
const navigate = mock();
const dismissTo = mock();
const warmWorld = mock(() => null);
const openPostComposer = mock();
const requestFeedTop = mock();

interface MockProps {
  accessibilityElementsHidden?: boolean;
  accessibilityHint?: string;
  accessibilityLabel?: string;
  children?: ReactNode | ((state: { pressed: boolean }) => ReactNode);
  importantForAccessibility?: string;
  onLongPress?: () => void;
  onPress?: () => void;
  onPressIn?: () => void;
  pointerEvents?: string;
  renderToHardwareTextureAndroid?: boolean;
}

function MockView({
  accessibilityElementsHidden,
  accessibilityHint,
  accessibilityLabel,
  children,
  importantForAccessibility,
  onLongPress,
  onPress,
  onPressIn,
  pointerEvents,
  renderToHardwareTextureAndroid,
}: MockProps) {
  const rendered =
    typeof children === "function" ? children({ pressed: false }) : children;
  if (onPress || onPressIn) {
    return (
      <button
        data-a11y-hint={accessibilityHint}
        data-label={accessibilityLabel}
        onClick={onPress}
        onContextMenu={onLongPress}
        onMouseEnter={onPressIn}
        type="button"
      >
        {rendered}
      </button>
    );
  }
  return (
    <div
      data-a11y-hidden={
        accessibilityElementsHidden === undefined
          ? undefined
          : String(accessibilityElementsHidden)
      }
      data-important={importantForAccessibility}
      data-label={accessibilityLabel}
      data-pointer={pointerEvents}
      data-texture={
        renderToHardwareTextureAndroid === undefined
          ? undefined
          : String(renderToHardwareTextureAndroid)
      }
    >
      {rendered}
    </div>
  );
}

mock.module("react-native", () => ({
  Animated: {
    Value: class {
      value: number;
      constructor(initial: number) {
        this.value = initial;
      }
      interpolate({ outputRange }: { outputRange: number[] }) {
        return outputRange[this.value] ?? outputRange[0];
      }
    },
    View: MockView,
    timing: (_value: unknown, config: { duration: number }) => {
      lastTimingDuration = config.duration;
      return {
        start: (done?: (result: { finished: boolean }) => void) => {
          finishAnimation = () => done?.({ finished: true });
        },
        stop: mock(),
      };
    },
  },
  Easing: {
    cubic: (t: number) => t,
    in: (fn: (t: number) => number) => fn,
    out: (fn: (t: number) => number) => fn,
  },
  Platform: { OS: "android" },
  Pressable: MockView,
  StyleSheet: { create: (styles: unknown) => styles },
  Text: MockView,
  useWindowDimensions: () => ({ width: 390 }),
  View: MockView,
}));

mock.module("react-native-reanimated", () => ({
  useReducedMotion: () => reduceMotion,
}));

mock.module("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ bottom: 16 }),
}));

mock.module("expo-linear-gradient", () => ({ LinearGradient: MockView }));
mock.module("react-native-svg", () => ({ Path: () => null, Svg: MockView }));
mock.module("lucide-react-native", () => ({
  Clapperboard: () => null,
  Compass: () => null,
  Globe: () => null,
  Home: () => null,
  MessagesSquare: () => null,
  Users: () => null,
}));
mock.module("@/components/surface/gradient-3d", () => ({
  Gradient3D: MockView,
}));
mock.module("@/features/auth/state/session", () => ({
  useSessionContext: () => ({ user: signedIn ? { id: "alice" } : null }),
}));
mock.module("@/features/composer/state/open-post-composer", () => ({
  openPostComposer,
}));
mock.module("@/features/feed/lib/header-visibility", () => ({
  subscribeHeaderVisibility: (listener: (hidden: boolean) => void) => {
    headerListeners.add(listener);
    return () => {
      headerListeners.delete(listener);
    };
  },
}));
mock.module("@/features/feed/state/feed-store", () => ({ requestFeedTop }));
mock.module("@/features/messages/state/use-unread-message-count", () => ({
  useUnreadMessageCount: () => 3,
}));
mock.module("@/features/world/use-world-pages", () => ({ warmWorld }));
mock.module("@/lib/interaction/haptics", () => ({ haptic }));
mock.module("@/lib/lifecycle/mobile-performance", () => ({
  mobileMark: mock(),
}));
mock.module("@/theme", () => ({
  APPLE_PANEL_SHADOWS: "",
  APPLE_PANEL_SHADOWS_DARK: "",
  useAppTheme: () => ({ isDark: false, theme: THEMES.light }),
}));
mock.module("expo-router", () => ({
  useIsFocused: () => focused,
  usePathname: () => pathname,
  useRouter: () => ({ dismissTo, navigate, push }),
}));

const { MobileBottomNav } = await import("./mobile-bottom-nav");

beforeEach(() => {
  focused = true;
  pathname = "/";
  signedIn = true;
  reduceMotion = false;
  lastTimingDuration = -1;
  finishAnimation = null;
  haptic.mockClear();
  push.mockClear();
  navigate.mockClear();
  dismissTo.mockClear();
  warmWorld.mockClear();
  openPostComposer.mockClear();
  requestFeedTop.mockClear();
  for (const listener of headerListeners) {
    listener(false);
  }
});

test("dock hides from touch and accessibility while scrolled away, reuses the visible dock texture, and honors reduced motion", async () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(() => root.render(<MobileBottomNav />));
    const dock = () => host.querySelector<HTMLElement>("[data-pointer]");
    expect(dock()?.dataset.pointer).toBe("box-none");
    expect(dock()?.dataset.texture).toBe("true");
    expect(dock()?.dataset.a11yHidden).toBe("false");
    expect(dock()?.dataset.important).toBe("auto");

    // Badge is hidden from accessibility because the tab button announces it via hint.
    const messages = host.querySelector<HTMLButtonElement>(
      'button[data-label="Messages"]'
    );
    expect(messages?.dataset.a11yHint).toBe("3 unread messages");
    expect(
      messages?.querySelector(
        '[data-a11y-hidden="true"][data-important="no-hide-descendants"]'
      )
    ).not.toBeNull();

    // Scroll hide enables hardware texture while moving and disables touches/a11y.
    await act(() => {
      for (const listener of headerListeners) {
        listener(true);
      }
    });
    expect(lastTimingDuration).toBe(220);
    expect(dock()?.dataset.pointer).toBe("none");
    expect(dock()?.dataset.a11yHidden).toBe("true");
    expect(dock()?.dataset.important).toBe("no-hide-descendants");
    expect(dock()?.dataset.texture).toBe("true");
    await act(() => finishAnimation?.());
    expect(dock()?.dataset.texture).toBe("false");

    // Reduced motion still reuses the visible surface without animating.
    reduceMotion = true;
    await act(() => root.render(<MobileBottomNav />));
    await act(() => {
      for (const listener of headerListeners) {
        listener(false);
      }
    });
    expect(lastTimingDuration).toBe(0);
    expect(dock()?.dataset.texture).toBe("true");
  } finally {
    await act(() => root.unmount());
  }
});

test("dock guards duplicate Create Post / login presses and ignores unfocused input and world warming", async () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(() => root.render(<MobileBottomNav />));
    const compose = host.querySelector<HTMLButtonElement>(
      'button[data-label="Create Post"]'
    );
    await act(() => {
      compose?.click();
      compose?.click();
    });
    expect(openPostComposer).toHaveBeenCalledTimes(1);
    expect(haptic.mock.calls).toEqual([["navigation"]]);

    // Unfocused dock ignores taps and press-in warming.
    focused = false;
    await act(() => root.render(<MobileBottomNav />));
    const world = host.querySelector<HTMLButtonElement>(
      'button[data-label="World"]'
    );
    await act(() => {
      const view = world?.ownerDocument.defaultView;
      if (view) {
        world?.dispatchEvent(
          new view.MouseEvent("mouseover", { bubbles: true })
        );
      }
      world?.click();
    });
    expect(warmWorld).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();

    // Refocusing resyncs to the latest global header visibility.
    for (const listener of headerListeners) {
      listener(true);
    }
    focused = true;
    await act(() => root.render(<MobileBottomNav />));
    expect(
      host.querySelector<HTMLElement>("[data-pointer]")?.dataset.pointer
    ).toBe("none");
  } finally {
    await act(() => root.unmount());
  }
});

for (const [label, href] of [
  ["Explore", "/discover"],
  ["Communities", "/communities"],
  ["Create Post", "/camera"],
] as const) {
  test(`${label} navigates once with the matching haptic`, async () => {
    const host = document.createElement("div");
    const root = createRoot(host);
    try {
      await act(() => root.render(<MobileBottomNav />));
      const button = host.querySelector<HTMLButtonElement>(
        `button[data-label="${label}"]`
      );
      await act(() => {
        if (href === "/camera") {
          const view = button?.ownerDocument.defaultView;
          if (view) {
            button?.dispatchEvent(
              new view.MouseEvent("contextmenu", { bubbles: true })
            );
          }
        }
        button?.click();
        button?.click();
      });
      expect(navigate.mock.calls).toEqual([[href]]);
      expect(haptic.mock.calls).toEqual([
        [href === "/camera" ? "camera" : "navigation"],
      ]);
      expect(openPostComposer).not.toHaveBeenCalled();
    } finally {
      await act(() => root.unmount());
    }
  });
}
