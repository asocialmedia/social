import { afterAll, beforeEach, expect, mock, test } from "bun:test";

import { Window } from "happy-dom";
import { act, useEffect, useState } from "react";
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

let reduceMotion = false;
let finishTiming: (() => void) | null = null;
const focusCleanups: (() => void)[] = [];
let backListener: (() => boolean) | null = null;
const removeBack = mock(() => {
  backListener = null;
});
const cancelAnimation = mock();

interface MockProps {
  accessibilityElementsHidden?: boolean;
  accessibilityLabel?: string;
  accessibilityViewIsModal?: boolean;
  children?: ReactNode;
  importantForAccessibility?: string;
  pointerEvents?: string;
  renderToHardwareTextureAndroid?: boolean;
  testID?: string;
}

function MockView({
  accessibilityElementsHidden,
  accessibilityLabel,
  accessibilityViewIsModal,
  children,
  importantForAccessibility,
  pointerEvents,
  renderToHardwareTextureAndroid,
  testID,
}: MockProps) {
  return (
    <div
      data-a11y-hidden={
        accessibilityElementsHidden === undefined
          ? undefined
          : String(accessibilityElementsHidden)
      }
      data-a11y-modal={
        accessibilityViewIsModal === undefined
          ? undefined
          : String(accessibilityViewIsModal)
      }
      data-important={importantForAccessibility}
      data-label={accessibilityLabel}
      data-pointer={pointerEvents}
      data-testid={testID}
      data-texture={
        renderToHardwareTextureAndroid === undefined
          ? undefined
          : String(renderToHardwareTextureAndroid)
      }
    >
      {children}
    </div>
  );
}

interface PanEvent {
  translationX: number;
  velocityX: number;
}
type PanHandler = (event: PanEvent, success: boolean) => void;
let panCallbacks: Record<string, PanHandler> = {};
function createPan() {
  const callbacks: Record<string, PanHandler> = {};
  panCallbacks = callbacks;
  const pan = new Proxy(callbacks, {
    get: (_, key: string) => (handler: PanHandler) => {
      if (key.startsWith("on")) {
        callbacks[key] = handler;
      }
      return pan;
    },
  });
  return pan;
}

mock.module("react-native", () => ({
  ActivityIndicator: () => <span>spinner</span>,
  BackHandler: {
    addEventListener: (_event: string, listener: () => boolean) => {
      backListener = listener;
      return { remove: removeBack };
    },
  },
  Keyboard: { dismiss: mock() },
  Platform: { OS: "android", select: () => ({}) },
  Pressable: MockView,
  StyleSheet: {
    absoluteFill: {},
    hairlineWidth: 0.5,
    create: (styles: unknown) => styles,
  },
  useWindowDimensions: () => ({ width: 390 }),
  View: MockView,
}));

mock.module("expo-router", () => ({
  useFocusEffect: (effect: () => undefined | (() => void)) => {
    useEffect(() => {
      const cleanup = effect();
      if (typeof cleanup === "function") {
        focusCleanups.push(cleanup);
        return cleanup;
      }
    }, [effect]);
  },
}));

mock.module("@/theme", () => ({
  useAppTheme: () => ({ isDark: false, theme: THEMES.light }),
}));

mock.module("react-native-gesture-handler", () => ({
  Gesture: { Pan: createPan },
  GestureDetector: MockView,
}));

function useSharedValue(initial: number | boolean) {
  // oxlint-disable-next-line react/hook-use-state -- Match Reanimated mutable shared value.
  const [shared] = useState(() => {
    let value = initial;
    return {
      get: () => value,
      set: (next: number | boolean) => {
        value = next;
      },
    };
  });
  return shared;
}

mock.module("react-native-reanimated", () => ({
  default: { View: MockView },
  Easing: { bezier: () => (t: number) => t },
  cancelAnimation,
  useAnimatedStyle: (read: () => unknown) => read(),
  useReducedMotion: () => reduceMotion,
  useSharedValue,
  withTiming: (
    target: number,
    _config: unknown,
    done?: (finished: boolean) => void
  ) => {
    finishTiming = () => done?.(true);
    return target;
  },
}));

mock.module("react-native-worklets", () => ({
  scheduleOnRN: <T,>(update: (value: T) => void, value: T) => update(value),
}));

const { SidebarReveal, useSidebarBack } = await import("./sidebar-reveal");

function AlwaysOnBackDrawer({ onBack }: { onBack: () => void }) {
  useSidebarBack(true, onBack);
  return <div data-testid="drawer-body">Drawer content</div>;
}

beforeEach(() => {
  reduceMotion = false;
  finishTiming = null;
  focusCleanups.length = 0;
  backListener = null;
  removeBack.mockClear();
  cancelAnimation.mockClear();
});

test("closing immediately releases a child drawer Back handler and hides modal/veil semantics while animating", async () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  const onBack = mock();
  const onOpenChange = mock();
  const render = (open: boolean) =>
    act(() =>
      root.render(
        <SidebarReveal
          onOpenChange={onOpenChange}
          open={open}
          side="right"
          sidebar={<AlwaysOnBackDrawer onBack={onBack} />}
        >
          <div>Main page</div>
        </SidebarReveal>
      )
    );
  try {
    await render(true);
    await act(() => finishTiming?.());
    expect(backListener).not.toBeNull();
    expect(host.querySelector('[data-a11y-modal="true"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="drawer-body"]')).not.toBeNull();

    // Closing starts the slide, keeps the drawer mounted, yet releases Back and modal focus right away.
    await render(false);
    expect(host.querySelector('[data-testid="drawer-body"]')).not.toBeNull();
    expect(backListener).toBeNull();
    expect(host.querySelector('[data-a11y-modal="true"]')).toBeNull();
    const veil = host.querySelector(
      '[data-label="Close sidebar"]'
    )?.parentElement;
    expect(veil?.dataset.pointer).toBe("none");
    expect(veil?.dataset.a11yHidden).toBe("true");
    expect(veil?.dataset.important).toBe("no-hide-descendants");
    expect(onBack).not.toHaveBeenCalled();

    // Blurring while closing cancels the animation, drops populated content and releases the hardware layer.
    await act(() => {
      for (const cleanup of focusCleanups.splice(0)) {
        cleanup();
      }
    });
    expect(cancelAnimation).toHaveBeenCalled();
    expect(host.querySelector('[data-texture="true"]')).toBeNull();
    expect(host.querySelector('[data-testid="drawer-body"]')).toBeNull();
  } finally {
    await act(() => root.unmount());
  }
});

test("external close mid-drag cancels the gesture finalizer so it cannot reopen", async () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  const onOpenChange = mock();
  const render = (open: boolean) =>
    act(() =>
      root.render(
        <SidebarReveal
          onOpenChange={onOpenChange}
          open={open}
          side="right"
          sidebar={<div>Drawer</div>}
        >
          <div>Main page</div>
        </SidebarReveal>
      )
    );
  try {
    await render(true);
    await act(() => finishTiming?.());
    await act(() => {
      panCallbacks.onStart({ translationX: 0, velocityX: 0 }, true);
      panCallbacks.onUpdate({ translationX: -90, velocityX: -500 }, true);
    });
    // Simulate hardware Back closing the drawer before onFinalize runs.
    await render(false);
    await act(() => {
      panCallbacks.onFinalize({ translationX: -120, velocityX: -700 }, true);
    });
    expect(onOpenChange).not.toHaveBeenCalled();
  } finally {
    await act(() => root.unmount());
  }
});

test("reduced motion opens and closes without entering moving phase or caching a hardware texture", async () => {
  reduceMotion = true;
  const host = document.createElement("div");
  const root = createRoot(host);
  const render = (open: boolean) =>
    act(() =>
      root.render(
        <SidebarReveal
          onOpenChange={mock()}
          open={open}
          side="right"
          sidebar={<div data-testid="drawer-body">Drawer</div>}
        >
          <div>Main page</div>
        </SidebarReveal>
      )
    );
  try {
    await render(true);
    expect(host.querySelector('[data-texture="true"]')).toBeNull();
    expect(host.querySelector('[data-a11y-modal="true"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="drawer-body"]')).not.toBeNull();
    await render(false);
    expect(host.querySelector('[data-texture="true"]')).toBeNull();
    expect(host.querySelector('[data-a11y-modal="true"]')).toBeNull();
  } finally {
    await act(() => root.unmount());
  }
});
