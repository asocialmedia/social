import { afterAll, expect, mock, test } from "bun:test";

import { Window } from "happy-dom";
import { act } from "react";
import { createRoot } from "react-dom/client";

const PULL_THRESHOLD = 90;

interface Touch {
  absoluteX: number;
  absoluteY: number;
}
interface TouchEvent {
  allTouches: Touch[];
  numberOfTouches: number;
}
interface Manager {
  activate: () => void;
  fail: () => void;
}

class MockGesture {
  down?: (event: TouchEvent, manager: Manager) => void;
  move?: (event: TouchEvent, manager: Manager) => void;
  update?: (event: { translationY: number }) => void;
  finalize?: (event: unknown, success: boolean) => void;
  activeOffsetY() {
    return this;
  }
  failOffsetX() {
    return this;
  }
  maxPointers() {
    return this;
  }
  onBegin(handler: () => void) {
    this.begin = handler;
    return this;
  }
  begin?: () => void;
  enabled() {
    return this;
  }
  runOnJS() {
    return this;
  }
  manualActivation() {
    return this;
  }
  simultaneousWithExternalGesture() {
    return this;
  }
  onTouchesDown(handler: NonNullable<MockGesture["down"]>) {
    this.down = handler;
    return this;
  }
  onTouchesMove(handler: NonNullable<MockGesture["move"]>) {
    this.move = handler;
    return this;
  }
  onUpdate(handler: NonNullable<MockGesture["update"]>) {
    this.update = handler;
    return this;
  }
  onFinalize(handler: NonNullable<MockGesture["finalize"]>) {
    this.finalize = handler;
    return this;
  }
}
const pans: MockGesture[] = [];
mock.module("react-native-gesture-handler", () => ({
  Gesture: {
    Native: () => new MockGesture(),
    Pan: () => {
      const gesture = new MockGesture();
      pans.push(gesture);
      return gesture;
    },
  },
}));
function AnimatedValue(initial: number) {
  let current = initial;
  return {
    setValue(value: number) {
      current = value;
    },
    get value() {
      return current;
    },
  };
}
const animate = () => ({ start() {} });
mock.module("react-native", () => ({
  Animated: { Value: AnimatedValue, spring: animate, timing: animate },
  Easing: { bezier() {} },
  Platform: { OS: "android" },
}));
mock.module("@/features/feed/components/pull-loader", () => ({
  PULL_THRESHOLD,
  PullLoader: () => null,
}));

const { usePullToRefresh } = await import("./use-pull-to-refresh");
const dom = new Window();
const originals = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({
  IS_REACT_ACT_ENVIRONMENT: true,
  document: dom.document,
  window: dom,
})) {
  originals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, {
    configurable: true,
    value,
    writable: true,
  });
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

test("refresh counts only the extra pull after reaching the top and ignores cancelled gestures", async () => {
  const refresh = mock(() => {});
  let offset = 1400;
  const reverse = mock(() => {});
  function Probe() {
    usePullToRefresh({
      failed: false,
      onRefresh: refresh,
      onReverseDrag: reverse,
      refreshing: false,
      scrollOffset: { get: () => offset },
    });
    return null;
  }
  const root = createRoot(document.createElement("div"));
  try {
    await act(() => root.render(<Probe />));
    const gesture = pans.at(-1);
    gesture?.begin?.();
    gesture?.update?.({ translationY: 4 });
    gesture?.finalize?.({ translationY: 4 }, false);
    expect(reverse).not.toHaveBeenCalled();
    gesture?.begin?.();
    gesture?.update?.({ translationY: 200 });
    gesture?.update?.({ translationY: 212 });
    gesture?.finalize?.({ translationY: 200 }, true);
    expect(reverse).toHaveBeenCalledTimes(1);
    expect(reverse).toHaveBeenCalledWith(200);
    expect(refresh).not.toHaveBeenCalled();
    gesture?.begin?.();
    offset = 0;
    gesture?.update?.({ translationY: 300 });
    gesture?.finalize?.({}, true);
    expect(refresh).not.toHaveBeenCalled();
    gesture?.begin?.();
    gesture?.update?.({ translationY: 20 });
    gesture?.update?.({ translationY: 220 });
    gesture?.finalize?.({}, false);
    expect(refresh).not.toHaveBeenCalled();
    gesture?.begin?.();
    gesture?.update?.({ translationY: 20 });
    gesture?.update?.({ translationY: 220 });
    gesture?.finalize?.({}, true);
    expect(refresh).toHaveBeenCalledTimes(1);
  } finally {
    await act(() => root.unmount());
  }
});

test("positive scroll offsets keep Android drags from refreshing mid-list", async () => {
  const refresh = mock(() => {});
  const offsets: ((offset: number) => void)[] = [];
  function Probe() {
    const pull = usePullToRefresh({
      failed: false,
      onRefresh: refresh,
      refreshing: false,
    });
    offsets.push(pull.onScrollOffset);
    return null;
  }
  const root = createRoot(document.createElement("div"));
  try {
    await act(() => root.render(<Probe />));
    const drag = (offset: number) => {
      offsets.at(-1)?.(offset);
      const gesture = pans.at(-1);
      gesture?.begin?.();
      gesture?.update?.({ translationY: 20 });
      gesture?.update?.({ translationY: 240 });
      gesture?.finalize?.({ translationY: 240 }, true);
    };
    drag(600);
    expect(refresh).not.toHaveBeenCalled();
    drag(0);
    expect(refresh).toHaveBeenCalledTimes(1);
  } finally {
    await act(() => root.unmount());
  }
});

test("one drag can extend the top once without also triggering refresh", async () => {
  const refresh = mock(() => {});
  const jump = mock(() => {});
  const extend = mock(() => jump);
  let offset = 0;
  const scrollOffset = { get: () => offset };
  function Probe({ pending }: { pending: boolean }) {
    usePullToRefresh({
      failed: false,
      onPullAbove: pending ? extend : undefined,
      onRefresh: refresh,
      refreshing: false,
      scrollOffset,
    });
    return null;
  }
  const root = createRoot(document.createElement("div"));
  try {
    await act(() => root.render(<Probe pending />));
    const gesture = pans.at(-1);
    gesture?.begin?.();
    gesture?.update?.({ translationY: 10 });
    gesture?.update?.({ translationY: 18 });
    expect(extend).not.toHaveBeenCalled();
    gesture?.update?.({ translationY: 55 });
    gesture?.update?.({ translationY: 65 });
    gesture?.finalize?.({ translationY: 65 }, true);
    expect(extend).toHaveBeenCalledTimes(1);
    expect(jump).toHaveBeenCalledWith("previous");
    expect(refresh).not.toHaveBeenCalled();

    gesture?.begin?.();
    gesture?.update?.({ translationY: 8 });
    gesture?.update?.({ translationY: 60 });
    offset = 400;
    await act(() => root.render(<Probe pending={false} />));
    expect(pans.at(-1)).toBe(gesture);
    gesture?.update?.({ translationY: 280 });
    gesture?.finalize?.({ translationY: 280 }, true);
    expect(extend).toHaveBeenCalledTimes(2);
    expect(jump).toHaveBeenCalledTimes(2);
    expect(jump).toHaveBeenLastCalledWith("newest");
    expect(refresh).not.toHaveBeenCalled();

    offset = 0;
    gesture?.begin?.();
    gesture?.update?.({ translationY: 8 });
    gesture?.update?.({ translationY: 220 });
    gesture?.finalize?.({ translationY: 220 }, true);
    expect(refresh).toHaveBeenCalledTimes(1);
  } finally {
    await act(() => root.unmount());
  }
});
