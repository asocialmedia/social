import { afterAll, expect, mock, test } from "bun:test";

import { Window } from "happy-dom";
import { act } from "react";
import { createRoot } from "react-dom/client";

import { pullLanding } from "@/features/feed/lib/home-pull";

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
  State: { FAILED: 1, CANCELLED: 3 },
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
const platform = { OS: "android" };
mock.module("react-native", () => ({
  Animated: { Value: AnimatedValue, spring: animate, timing: animate },
  Easing: { bezier() {} },
  Platform: platform,
}));
mock.module("@/features/feed/components/pull-loader", () => ({
  PULL_THRESHOLD,
  PullLoader: () => null,
}));

let completeSnap: ((done: boolean) => void) | undefined;
let snapDuration: number | undefined;
mock.module("react-native-reanimated", () => ({
  Easing: { bezier: (...points: number[]) => points },
  withTiming: (
    target: number,
    options: { duration: number },
    done: (done: boolean) => void
  ) => {
    snapDuration = options.duration;
    completeSnap = done;
    return target;
  },
}));
const scheduleOnRN = mock(
  (run: (...args: unknown[]) => void, ...args: unknown[]) => run(...args)
);
mock.module("react-native-worklets", () => ({ scheduleOnRN }));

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
  const travel = mock((_distance: number) => {});
  const extend = mock(() => travel);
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
    expect(travel).toHaveBeenCalledWith(55);
    gesture?.update?.({ translationY: 65 });
    gesture?.finalize?.({ translationY: 65 }, true);
    expect(extend).toHaveBeenCalledTimes(1);
    expect(travel).toHaveBeenLastCalledWith(65, true);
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
    expect(travel).toHaveBeenLastCalledWith(280, true);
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

function cell<T>(initial: T) {
  let value = initial;
  return {
    get: () => value,
    set: (next: T) => {
      value = next;
    },
  };
}

test("a measured Home preview tracks the finger, rolls back and settles only once", async () => {
  const edge = {
    limit: cell(280),
    origin: cell(0),
    shift: cell(0),
    dragging: cell(false),
  };
  const scrollOffset = cell(800);
  const settle = mock((distance: number) => {
    edge.shift.set(distance);
  });
  const refresh = mock(() => {});
  function Probe() {
    usePullToRefresh({
      edge,
      scrollOffset,
      failed: false,
      refreshing: false,
      onPullAbove: () => settle,
      onRefresh: refresh,
    });
    return null;
  }
  const root = createRoot(document.createElement("div"));
  try {
    await act(() => root.render(<Probe />));
    const pan = pans.at(-1);
    const move = (translationY: number) => pan?.update?.({ translationY });
    pan?.begin?.();
    move(55);
    scrollOffset.set(0);
    move(100);
    move(180);
    expect(edge.shift.get()).toBe(80);
    move(600);
    expect(edge.shift.get()).toBe(280);
    move(120);
    expect(edge.shift.get()).toBe(20);
    expect(settle).not.toHaveBeenCalled();
    pan?.finalize?.({ translationY: 120 }, false);
    expect(settle).toHaveBeenLastCalledWith(0, true);
    expect(edge.shift.get()).toBe(0);
    pan?.begin?.();
    move(206);
    pan?.finalize?.({ translationY: 202 }, true);
    expect(settle).toHaveBeenLastCalledWith(202, true);
    expect(settle).toHaveBeenCalledTimes(2);
    expect(refresh).not.toHaveBeenCalled();
  } finally {
    await act(() => root.unmount());
  }
});

test("a measured feed snaps before admitting rows and skips an interrupted release", async () => {
  const edge = {
    limit: cell(420),
    origin: cell(0),
    shift: cell(0),
    dragging: cell(false),
    snap: (travel: number) => (travel >= 64 ? 420 : 0),
  };
  const settle = mock(() => {});
  const refresh = mock(() => {});
  const scrollOffset = cell(0);
  function Probe() {
    usePullToRefresh({
      edge,
      scrollOffset,
      failed: false,
      refreshing: false,
      onPullAbove: () => settle,
      onRefresh: refresh,
    });
    return null;
  }
  const root = createRoot(document.createElement("div"));
  try {
    await act(() => root.render(<Probe />));
    const pan = pans.at(-1);
    for (const done of [false, true]) {
      pan?.begin?.();
      pan?.update?.({ translationY: 180 });
      pan?.finalize?.({ translationY: 190 }, true);
      expect(edge.shift.get()).toBe(420);
      expect(settle).not.toHaveBeenCalled();
      if (!done) {
        pan?.begin?.();
        expect(edge.shift.get()).toBe(0);
      }
      completeSnap?.(done);
    }
    expect(settle).toHaveBeenCalledTimes(1);
    expect(settle).toHaveBeenLastCalledWith(420, true, true);
    expect(refresh).not.toHaveBeenCalled();
  } finally {
    await act(() => root.unmount());
  }
});

test("an unassisted pull stops mid-card and a second pull counts only the travel past zero", async () => {
  const offset = cell(0);
  const reverse = mock(() => {});
  const edge = {
    limit: cell(900),
    origin: cell(0),
    shift: cell(0),
    dragging: cell(false),
    snap: (travel: number) => (travel < 64 ? 0 : travel),
  };
  const settle = mock(
    (_travel: number, _released?: boolean, _settled?: boolean) => {}
  );
  const refresh = mock(() => {});
  function Probe() {
    usePullToRefresh({
      edge,
      scrollOffset: offset,
      onReverseDrag: reverse,
      failed: false,
      refreshing: false,
      onPullAbove: () => settle,
      onRefresh: refresh,
    });
    return null;
  }
  const root = createRoot(document.createElement("div"));
  try {
    await act(() => root.render(<Probe />));
    const pan = pans.at(-1);
    pan?.begin?.();
    pan?.update?.({ translationY: 165 });
    pan?.finalize?.({ translationY: 165, velocityY: 0 }, true);
    expect(edge.shift.get()).toBe(165);
    expect(settle).toHaveBeenLastCalledWith(165, true, true);
    edge.shift.set(0);
    offset.set(735);
    pan?.begin?.();
    pan?.update?.({ translationY: 220 });
    pan?.update?.({ translationY: 400 });
    expect(reverse).toHaveBeenCalledTimes(1);
    expect(edge.shift.get()).toBe(0);
    offset.set(0);
    pan?.update?.({ translationY: 735 });
    pan?.update?.({ translationY: 840 });
    pan?.finalize?.({ translationY: 840, velocityY: 0 }, true);
    expect(edge.shift.get()).toBe(105);
    expect(settle).toHaveBeenLastCalledWith(105, true, true);
    expect(refresh).not.toHaveBeenCalled();
  } finally {
    await act(() => root.unmount());
  }
});

test("iOS spring-back does not start a second preview and reversal cancels", async () => {
  platform.OS = "ios";
  const refresh = mock(() => {});
  const move = mock((_travel: number, _released?: boolean) => {});
  const start = mock(() => move);
  const samples: ReturnType<typeof usePullToRefresh>[] = [];
  function Probe() {
    samples.push(
      usePullToRefresh({
        failed: false,
        refreshing: false,
        onRefresh: refresh,
        onPullAbove: start,
      })
    );
    return null;
  }
  const root = createRoot(document.createElement("div"));
  try {
    await act(() => root.render(<Probe />));
    const pull = samples.at(-1);
    pull?.onScrollOffset(-120);
    pull?.onScrollEndDrag();
    pull?.onScrollOffset(-65);
    pull?.onScrollOffset(-16);
    pull?.onScrollOffset(0);
    expect(start).toHaveBeenCalledTimes(1);
    expect(move).toHaveBeenLastCalledWith(120, true);
    pull?.onScrollOffset(-90);
    pull?.onScrollOffset(0);
    pull?.onScrollEndDrag();
    expect(move).toHaveBeenLastCalledWith(0, true);
    expect(refresh).not.toHaveBeenCalled();
  } finally {
    platform.OS = "android";
    await act(() => root.unmount());
  }
});

test("a drag on the pill scrolls the remaining post before handing off to the preview", async () => {
  const offset = cell(220);
  const moveFromPill = mock((travel: number) => {
    offset.set(Math.max(0, 220 - travel));
  });
  const edge = {
    limit: cell(700),
    origin: cell(0),
    shift: cell(0),
    dragging: cell(false),
    moveFromPill,
    snap: mock((travel: number, _velocity: number) => travel),
  };
  const settle = mock(() => {});
  const refresh = mock(() => {});
  function Probe() {
    usePullToRefresh({
      edge,
      scrollOffset: offset,
      failed: false,
      refreshing: false,
      onPullAbove: () => settle,
      onRefresh: refresh,
    });
    return null;
  }
  const root = createRoot(document.createElement("div"));
  try {
    await act(() => root.render(<Probe />));
    const pan = pans.at(-1);
    pan?.begin?.();
    pan?.update?.({ translationY: 120 });
    expect(offset.get()).toBe(100);
    expect(edge.shift.get()).toBe(0);
    pan?.update?.({ translationY: 220 });
    pan?.update?.({ translationY: 350 });
    pan?.update?.({ translationY: 360 });
    expect(moveFromPill).toHaveBeenCalledTimes(3);
    expect(edge.shift.get()).toBe(140);
    pan?.finalize?.({ translationY: 360, velocityY: 375 }, true);
    expect(edge.snap).toHaveBeenCalledWith(140, 375);
    expect(settle).toHaveBeenCalledWith(140, true, true);
    expect(refresh).not.toHaveBeenCalled();
  } finally {
    await act(() => root.unmount());
  }
});

test("a second pull catches the gliding Android strip without flashing zero", async () => {
  const settle = mock(() => {});
  const edge = {
    carry: cell(0),
    limit: cell(720),
    origin: cell(0),
    shift: cell(0),
    dragging: cell(false),
    snap: (travel: number, velocity: number) => travel + velocity / 10,
  };
  const offset = cell(0);
  function Probe() {
    usePullToRefresh({
      edge,
      scrollOffset: offset,
      failed: false,
      refreshing: false,
      onPullAbove: () => settle,
      onRefresh: mock(),
    });
    return null;
  }
  const root = createRoot(document.createElement("div"));
  try {
    await act(() => root.render(<Probe />));
    const pan = pans.at(-1);
    pan?.begin?.();
    pan?.update?.({ translationY: 145 });
    pan?.finalize?.({ translationY: 145, velocityY: 500 }, true);
    edge.shift.set(171);
    pan?.begin?.();
    completeSnap?.(false);
    expect(edge.shift.get()).toBe(171);
    pan?.update?.({ translationY: 40 });
    expect(edge.shift.get()).toBe(211);
    pan?.finalize?.({ translationY: 63, velocityY: 0 }, true);
    expect(settle).not.toHaveBeenCalled();
    completeSnap?.(true);
    expect(settle).toHaveBeenCalledTimes(1);
    expect(settle).toHaveBeenCalledWith(234, true, true);
    pan?.begin?.();
    pan?.finalize?.({ translationY: 0 }, false);
    expect(edge.shift.get()).toBe(0);
    expect(settle).toHaveBeenCalledTimes(1);
    offset.set(120);
    edge.shift.set(64);
    pan?.begin?.();
    expect(edge.shift.get()).toBe(0);
  } finally {
    await act(() => root.unmount());
  }
});

test("returning through a long feed stays off JS until the refresh edge", async () => {
  const offset = cell(1500);
  const reverse = mock(() => {});
  const refresh = mock(() => {});
  const edge = {
    limit: cell(0),
    origin: cell(0),
    shift: cell(0),
    dragging: cell(false),
  };
  function Probe() {
    usePullToRefresh({
      edge,
      scrollOffset: offset,
      onReverseDrag: reverse,
      failed: false,
      refreshing: false,
      onRefresh: refresh,
    });
    return null;
  }
  const root = createRoot(document.createElement("div"));
  try {
    await act(() => root.render(<Probe />));
    const pan = pans.at(-1);
    pan?.begin?.();
    scheduleOnRN.mockClear();
    for (let i = 1; i <= 120; i += 1) {
      pan?.update?.({ translationY: i * 10 });
    }
    expect(scheduleOnRN).toHaveBeenCalledTimes(1);
    expect(reverse).toHaveBeenCalledTimes(1);
    offset.set(0);
    pan?.update?.({ translationY: 1500 });
    pan?.update?.({ translationY: 1520 });
    pan?.finalize?.({ translationY: 1520 }, true);
    expect(refresh).not.toHaveBeenCalled();

    // A drag that begins at zero can cross the same boundary twice.
    pan?.begin?.();
    scheduleOnRN.mockClear();
    offset.set(600);
    for (let i = 1; i <= 120; i += 1) {
      pan?.update?.({ translationY: -i * 5 });
    }
    expect(scheduleOnRN).toHaveBeenCalledTimes(1);
    offset.set(0);
    pan?.update?.({ translationY: 200 });
    pan?.update?.({ translationY: 215 });
    pan?.finalize?.({ translationY: 215 }, true);
    expect(refresh).not.toHaveBeenCalled();
  } finally {
    await act(() => root.unmount());
  }
});

test("native queued pulls follow small movements and retain overshoot at a coalesced top crossing", async () => {
  const offset = cell(0);
  const edge = {
    distanceToHead: cell(0),
    limit: cell(740),
    origin: cell(0),
    shift: cell(0),
    dragging: cell(false),
    snap: (travel: number, velocity: number) => travel + (velocity > 0 ? 4 : 0),
  };
  const settle = mock(() => {});
  const refresh = mock(() => {});
  function Probe() {
    usePullToRefresh({
      edge,
      scrollOffset: offset,
      onPullAbove: () => settle,
      onRefresh: refresh,
      failed: false,
      refreshing: false,
    });
    return null;
  }
  const root = createRoot(document.createElement("div"));
  try {
    await act(() => root.render(<Probe />));
    const pan = pans.at(-1);
    pan?.begin?.();
    pan?.update?.({ translationY: 6 });
    expect(edge.shift.get()).toBe(6);
    pan?.update?.({ translationY: 26 });
    pan?.finalize?.({ translationY: 26, velocityY: 0 }, true);
    expect(settle).toHaveBeenCalledWith(26, true, true);
    edge.shift.set(0);
    offset.set(83);
    pan?.begin?.();
    pan?.update?.({ translationY: 68 });
    expect(edge.shift.get()).toBe(0);
    offset.set(0);
    pan?.update?.({ translationY: 111 });
    expect(edge.shift.get()).toBe(28);
    pan?.update?.({ translationY: 101 });
    expect(edge.shift.get()).toBe(18);
    pan?.finalize?.({ translationY: 101, velocityY: 0 }, true);
    expect(settle).toHaveBeenCalledTimes(2);
    expect(settle).toHaveBeenLastCalledWith(18, true, true);
    edge.shift.set(0);
    pan?.begin?.();
    pan?.update?.({ translationY: 30 });
    pan?.finalize?.({ translationY: 30, velocityY: 200 }, true);
    expect(snapDuration).toBeCloseTo(57.14, 2);
    expect(settle).toHaveBeenCalledTimes(2);
    completeSnap?.(true);
    expect(settle).toHaveBeenLastCalledWith(34, true, true);
    expect(refresh).not.toHaveBeenCalled();
  } finally {
    await act(() => root.unmount());
  }
});

test("a touch stops a multi-post fling at the painted pixel without admitting its original target", async () => {
  const heights = [240, 810, 190];
  const edge = {
    carry: cell(0),
    distanceToHead: cell(0),
    limit: cell(1240),
    origin: cell(0),
    shift: cell(0),
    dragging: cell(false),
    snap: (travel: number, velocity: number) =>
      pullLanding(heights, travel, velocity),
  };
  const settle = mock(() => {});
  const refresh = mock(() => {});
  function Probe() {
    usePullToRefresh({
      edge,
      scrollOffset: cell(0),
      failed: false,
      refreshing: false,
      onPullAbove: () => settle,
      onRefresh: refresh,
    });
    return null;
  }
  const root = createRoot(document.createElement("div"));
  try {
    await act(() => root.render(<Probe />));
    const pan = pans.at(-1);
    const fling = () => {
      pan?.begin?.();
      pan?.update?.({ translationY: 130 });
      pan?.finalize?.({ translationY: 130, velocityY: 3000 }, true);
    };
    fling();
    expect(edge.shift.get()).toBe(1240);
    expect(snapDuration).toBeCloseTo(1057.14, 2);
    expect(settle).not.toHaveBeenCalled();
    edge.shift.set(380);
    pan?.begin?.();
    completeSnap?.(false);
    pan?.finalize?.({ state: 1, translationX: 0, translationY: 0 }, false);
    expect(edge.shift.get()).toBe(380);
    expect(settle).toHaveBeenCalledTimes(1);
    expect(settle).toHaveBeenCalledWith(380, true, true);
    edge.shift.set(0);
    fling();
    completeSnap?.(true);
    expect(settle).toHaveBeenCalledTimes(2);
    expect(settle).toHaveBeenLastCalledWith(1240, true, true);
    expect(refresh).not.toHaveBeenCalled();
  } finally {
    await act(() => root.unmount());
  }
});

test("a partial first post hands off its unused native fling once, only at zero", async () => {
  const offset = cell(426);
  const continuation = { pinned: cell(426), velocity: cell(0) };
  const edge = {
    continuation,
    distanceToHead: cell(0),
    limit: cell(1600),
    origin: cell(0),
    shift: cell(0),
    dragging: cell(false),
    snap: (travel: number, velocity: number) =>
      pullLanding([300, 500, 800], travel, velocity),
  };
  const settle = mock(() => {});
  const refresh = mock(() => {});
  const samples: ReturnType<typeof usePullToRefresh>[] = [];
  function Probe() {
    samples.push(
      usePullToRefresh({
        edge,
        scrollOffset: offset,
        failed: false,
        refreshing: false,
        onPullAbove: () => settle,
        onRefresh: refresh,
      })
    );
    return null;
  }
  const root = createRoot(document.createElement("div"));
  try {
    await act(() => root.render(<Probe />));
    const pan = pans.at(-1);
    const release = (velocityY: number, success = true) => {
      offset.set(426);
      pan?.begin?.();
      offset.set(85);
      pan?.update?.({ translationY: 341 });
      pan?.finalize?.({ translationY: 341, velocityY }, success);
    };
    release(500);
    expect(continuation.velocity.get()).toBe(0);
    release(2300, false);
    expect(continuation.velocity.get()).toBe(0);
    continuation.pinned.set(0);
    release(2300);
    expect(continuation.velocity.get()).toBe(0);
    continuation.pinned.set(426);
    release(2300);
    expect(continuation.velocity.get()).toBeGreaterThan(0);
    pan?.begin?.();
    expect(continuation.velocity.get()).toBe(0);
    release(2300);
    expect(edge.shift.get()).toBe(0);
    offset.set(0);
    samples.at(-1)?.onHeadReached();
    expect(edge.shift.get()).toBeCloseTo(740.2, 1);
    expect(continuation.velocity.get()).toBe(0);
    expect(settle).not.toHaveBeenCalled();
    completeSnap?.(true);
    samples.at(-1)?.onHeadReached();
    expect(settle).toHaveBeenCalledTimes(1);
    expect(settle).toHaveBeenCalledWith(edge.shift.get(), true, true);
    expect(refresh).not.toHaveBeenCalled();
  } finally {
    await act(() => root.unmount());
  }
});
