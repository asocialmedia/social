// Pull-to-refresh, shared by every scrollable that refreshes, so each screen
// gets the app's 3D loader instead of the stock RefreshControl.
//
// The pull is measured two different ways, because the platforms differ:
// iOS bounces natively, so the distance reads straight off the negative
// content offset. Android clamps that offset at zero, so a vertical pan
// captured at the top of the list measures the pull instead, with
// rubber-band resistance, running simultaneously with the list's own native
// scroll gesture.
//
// The two paths converge on the same refs, which is why the loader never
// needs to know which platform produced the distance.
//
// Everything is ref-driven on purpose: a pull gesture must not re-render the
// list on every frame. The screen only hands the hook its refresh function
// and refreshing flag, and the hook hands back the handlers, the two
// gestures, the shift value and a ready-made loader element.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { RefObject } from "react";
import { Animated, Easing, Platform } from "react-native";
import type { NativeScrollEvent, NativeSyntheticEvent } from "react-native";
import { Gesture, State } from "react-native-gesture-handler";
import { Easing as MotionEasing, withTiming } from "react-native-reanimated";
import type { SharedValue } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

import {
  PULL_THRESHOLD,
  PullLoader,
} from "@/features/feed/components/pull-loader";
import { SHOW_SLIP } from "@/features/feed/lib/header-visibility";
import {
  minimumPullVelocity,
  pullCoastDistance,
  remainingPullVelocity,
  withinPulledPost,
  pullGlideDuration,
} from "@/features/feed/lib/home-pull";
import { mobileMark } from "@/lib/lifecycle/mobile-performance";
import { REFRESH_TIMING } from "@/lib/lifecycle/refresh-timing";

import { pullDistance } from "./android-pull";

// Where the Android list parks while refreshing: the 44px loader chip at
// top 12 plus breathing room.
const PULL_PARK = 64;

// Android pull, on native gestures: a JS responder loses the drag to the
// native scroll view the moment it starts, so the pull is a gesture-handler
// Pan running simultaneously with the list's own native scroll gesture. It
// measures only the extra drag made once the list reaches the top, so
// scrolling back up and continuing into a deliberate pull works. Horizontal drags fail it and
// stay with whatever horizontal gesture the screen owns (a pager, a
// swipe-back). Built once; the handlers only read refs.
function createNativeScrollGesture() {
  return Gesture.Native();
}

interface EdgePosition<T> {
  get: () => T;
  set: (next: T) => void;
}

function glideOut(progress: number) {
  "worklet";
  return progress * (2 - progress);
}

function pullTiming(distance: number, velocity: number) {
  "worklet";
  if (distance > 0 && velocity > minimumPullVelocity) {
    return {
      duration: pullGlideDuration(distance, velocity),
      easing: MotionEasing.bezier(0.175, 0.5, 0.35, 1),
    };
  }
  return {
    duration: Math.min(135, 48 + Math.abs(distance) * 0.45),
    easing: glideOut,
  };
}

interface EdgePreview {
  distanceToHead?: EdgePosition<number>;
  carry?: EdgePosition<number>;
  continuation?: {
    velocity: EdgePosition<number>;
    pinned: EdgePosition<number>;
  };
  snap?: (travel: number, velocity: number) => number;
  moveFromPill?: (travel: number) => void;
  limit: EdgePosition<number>;
  origin: EdgePosition<number>;
  shift: EdgePosition<number>;
  dragging: EdgePosition<boolean>;
}

function createPullGestures(refs: {
  edge?: EdgePreview;
  nativeScroll: ReturnType<typeof createNativeScrollGesture>;
  enabled: boolean;
  // The list's slide: follows the pull, parks under the loader while
  // refreshing, springs home otherwise.
  pullShift: Animated.Value;
  pullRef: RefObject<number>;
  pullUpdateRef: RefObject<((distance: number) => void) | null>;
  refreshRef: RefObject<() => void>;
  aboveRef: RefObject<StartAbove | undefined>;
  onReverseDrag?: (distance: number) => void;
  refreshingRef: RefObject<boolean>;
  scrollOffsetRef: RefObject<number>;
  scrollOffset?: Pick<SharedValue<number>, "get">;
}) {
  let baseline: number | null = null;
  let reportedReverse = false;
  let above: ReturnType<StartAbove>;
  const offset = () => refs.scrollOffset?.get() ?? refs.scrollOffsetRef.current;
  const resetPull = () => {
    baseline = null;
    refs.pullRef.current = 0;
    refs.pullUpdateRef.current?.(0);
  };
  const { nativeScroll, edge, scrollOffset } = refs;
  const begin = (startedAtHead?: boolean) => {
    reportedReverse = false;
    above = undefined;
    resetPull();
    if (startedAtHead ?? offset() <= 0) {
      baseline = 0;
    }
  };
  const reverseInList = (translationY: number) => {
    if (!reportedReverse) {
      reportedReverse = true;
      refs.onReverseDrag?.(translationY);
    }
  };
  const leaveHead = () => {
    baseline = null;
    if (refs.pullRef.current > 0) {
      resetPull();
      refs.pullShift.setValue(0);
    }
  };
  const update = (translationY: number) => {
    if (above) {
      above(Math.max(0, translationY - (baseline ?? 0)));
      return;
    }
    if (
      !reportedReverse &&
      refs.onReverseDrag &&
      translationY > SHOW_SLIP &&
      offset() > 0
    ) {
      reportedReverse = true;
      refs.onReverseDrag(translationY);
    }
    if (refs.refreshingRef.current || offset() > 0) {
      leaveHead();
      return;
    }
    if (baseline === null) {
      baseline = translationY;
    }
    const distance = pullDistance(translationY, baseline);
    if (distance > SHOW_SLIP && refs.aboveRef.current) {
      above = refs.aboveRef.current();
      if (above) {
        above(translationY - baseline);
        refs.pullUpdateRef.current?.(0);
        refs.pullShift.setValue(0);
        refs.pullRef.current = 0;
        return;
      }
    }
    if (Math.abs(distance - refs.pullRef.current) > 1) {
      refs.pullRef.current = distance;
      refs.pullUpdateRef.current?.(distance);
      refs.pullShift.setValue(distance);
    }
  };
  const finish = (translationY: number, success: boolean, settled = false) => {
    if (above) {
      const travel = Math.max(0, translationY - (baseline ?? 0));
      if (settled) {
        above(success ? travel : 0, true, true);
      } else {
        above(success ? travel : 0, true);
      }
      above = undefined;
      baseline = null;
      mobileMark("pull.release", { action: success ? "reveal" : "cancel" });
      return;
    }
    if (!reportedReverse && success && translationY > 0 && offset() > 0) {
      refs.onReverseDrag?.(translationY);
    }
    const trigger =
      success &&
      offset() <= 0 &&
      !refs.refreshingRef.current &&
      refs.pullRef.current > PULL_THRESHOLD;
    if (!trigger && refs.pullRef.current === 0) {
      baseline = null;
      return;
    }
    if (trigger) {
      mobileMark("pull.release", { action: "refresh" });
      refs.refreshRef.current();
    }
    Animated.spring(refs.pullShift, {
      bounciness: 0,
      toValue: trigger ? PULL_PARK : 0,
      useNativeDriver: Platform.OS !== "web",
    }).start();
    resetPull();
  };
  const startPreview = () => {
    above = refs.aboveRef.current?.();
    baseline = 0;
    refs.pullRef.current = 0;
    refs.pullUpdateRef.current?.(0);
    refs.pullShift.setValue(0);
  };
  const finishPreview = (travel: number, success: boolean, settled = false) => {
    if (above) {
      finish(travel, success, settled);
    } else {
      edge?.shift.set(0);
    }
  };
  const onHeadReached = () => {
    "worklet";
    const continuation = edge?.continuation;
    if (!continuation || !edge?.snap) {
      return;
    }
    const velocity = continuation.velocity.get();
    if (velocity <= 0) {
      return;
    }
    continuation.velocity.set(0);
    const distance = edge.snap(pullCoastDistance(velocity), 0);
    if (distance > 0 && edge.limit.get() > 0 && !edge.dragging.get()) {
      scheduleOnRN(startPreview);
      edge.shift.set(
        withTiming(distance, pullTiming(distance, velocity), (done) => {
          if (done) {
            scheduleOnRN(finishPreview, distance, true, true);
          }
        })
      );
    }
  };
  // Keep all state transitions on the same gesture event path. Only the
  // start and release of a measured preview need to cross to React.
  const pull = Gesture.Pan()
    .enabled(refs.enabled)
    .activeOffsetY(edge?.distanceToHead ? 5 : 8)
    .failOffsetX([-16, 16])
    .maxPointers(1)
    .simultaneousWithExternalGesture(nativeScroll)
    .onBegin(() => {
      "worklet";
      if (edge && scrollOffset) {
        // Stop the old glide at its current pixel. A new downward pan can
        // take over that exposed distance without first closing the strip.
        edge.continuation?.velocity.set(0);
        const shown = edge.shift.get();
        const carry =
          edge.carry && scrollOffset.get() <= 0 && edge.limit.get() > 0
            ? Math.min(edge.limit.get(), shown)
            : 0;
        edge.carry?.set(carry);
        if (shown !== 0) {
          edge.shift.set(carry);
        }
        const remaining = Math.max(0, scrollOffset.get());
        edge.distanceToHead?.set(remaining);
        const atHead = remaining === 0;
        edge.origin.set(atHead ? 0 : -1);
        edge.dragging.set(false);
        scheduleOnRN(begin, atHead);
        return;
      }
      scheduleOnRN(begin);
    })
    .onUpdate((event) => {
      "worklet";
      if (edge && scrollOffset && edge.limit.get() > 0) {
        if (!edge.dragging.get()) {
          edge.moveFromPill?.(event.translationY);
          if (scrollOffset.get() > 0) {
            // Stay off the React thread while traversing a partial card.
            // A single notification can reveal the dock. Only the worklet
            // decides when the native scroll reaches the beginning.
            if (edge.origin.get() !== -2) {
              if (event.translationY > SHOW_SLIP) {
                edge.origin.set(-2);
                scheduleOnRN(reverseInList, event.translationY);
              } else {
                edge.origin.set(-1);
              }
            }
            return;
          }
          const carried = Math.min(edge.carry?.get() ?? 0, edge.shift.get());
          if (carried > 0) {
            edge.origin.set(-carried);
          } else if (edge.origin.get() < 0) {
            // The zero-offset event can arrive a frame after the pan has
            // already crossed it. Retain the part beyond the old offset.
            const crossing = edge.distanceToHead?.get() ?? event.translationY;
            edge.origin.set(Math.min(event.translationY, crossing));
          }
          // The recognizer has already rejected tap jitter. A preview can
          // move immediately without committing anything until release.
          if (
            event.translationY - edge.origin.get() <=
            (edge.distanceToHead ? 0 : SHOW_SLIP)
          ) {
            return;
          }
          edge.carry?.set(0);
          edge.dragging.set(true);
          scheduleOnRN(startPreview);
        }
        edge.shift.set(
          Math.max(
            0,
            Math.min(edge.limit.get(), event.translationY - edge.origin.get())
          )
        );
        return;
      }
      if (edge && scrollOffset && !edge.dragging.get()) {
        // Reversing through a list with no pending posts needs only one
        // dock notification. Start measuring refresh at the actual crossing.
        if (scrollOffset.get() > 0) {
          if (edge.origin.get() >= 0) {
            edge.origin.set(-1);
            scheduleOnRN(leaveHead);
          }
          if (edge.origin.get() !== -2 && event.translationY > SHOW_SLIP) {
            edge.origin.set(-2);
            scheduleOnRN(reverseInList, event.translationY);
          }
          return;
        }
        edge.origin.set(0);
      }
      if (!edge?.dragging.get()) {
        scheduleOnRN(update, event.translationY);
      }
    })
    .onFinalize((event, success) => {
      "worklet";
      if (edge?.dragging.get()) {
        edge.dragging.set(false);
        const travel = Math.max(0, event.translationY - edge.origin.get());
        if (edge.snap) {
          // Finish the visual motion on the gesture thread even when the
          // JS thread is busy mounting images or processing a background read.
          const velocity = event.velocityY ?? 0;
          const target = success ? edge.snap(travel, velocity) : 0;
          const shown = edge.shift.get();
          const delta = Math.abs(shown - target);
          if (
            delta < 1 ||
            (edge.distanceToHead &&
              target > shown &&
              velocity <= minimumPullVelocity)
          ) {
            edge.shift.set(target);
            scheduleOnRN(finishPreview, target, success, true);
            return;
          }
          edge.shift.set(
            withTiming(
              target,
              edge.distanceToHead
                ? pullTiming(target - shown, velocity)
                : { duration: Math.min(180, 82 + delta * 0.8) },
              (done) => {
                if (done) {
                  scheduleOnRN(finishPreview, target, success, true);
                }
              }
            )
          );
        } else {
          scheduleOnRN(finishPreview, travel, success);
        }
        return;
      }
      if (edge?.carry && edge.carry.get() > 0) {
        edge.carry.set(0);
        // A stationary touch brakes the previous fling. Settle only the
        // distance actually on screen, never the cancelled animation target.
        if (
          edge.distanceToHead &&
          edge.snap &&
          event.state === State.FAILED &&
          Math.abs(event.translationX) < 16 &&
          Math.abs(event.translationY) < 5 &&
          scrollOffset?.get() === 0
        ) {
          const stopped = edge.snap(edge.shift.get(), 0);
          if (stopped > 0) {
            edge.shift.set(stopped);
            scheduleOnRN(startPreview);
            scheduleOnRN(finishPreview, stopped, true, true);
            return;
          }
        }
        if (edge.shift.get() > 0) {
          edge.shift.set(withTiming(0, { duration: 120 }));
        }
      }
      // Arm a continuation only inside a partially revealed first post.
      // Native scrolling owns the remaining pixels until it reports zero.
      if (
        edge?.continuation &&
        success &&
        scrollOffset &&
        edge.limit.get() > 0
      ) {
        const remaining = scrollOffset.get();
        if (withinPulledPost(remaining, edge.continuation.pinned.get())) {
          edge.continuation.velocity.set(
            remainingPullVelocity(event.velocityY, remaining)
          );
        }
      }
      scheduleOnRN(finish, event.translationY, success);
    });
  return { nativeScroll, pull, onHeadReached };
}

export interface PullToRefresh {
  // Wrap the shifting view in these, outermost first, exactly as the feed
  // does: the pan on the outer, the native scroll passthrough on the inner.
  gesture: ReturnType<typeof createPullGestures>["pull"];
  nativeScrollGesture: ReturnType<typeof createPullGestures>["nativeScroll"];
  onHeadReached: () => void;
  // Hand to the scrollable's onScroll; it also feeds the iOS bounce path.
  onScroll: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
  // UI-thread lists forward only top-edge crossings and bounce distances.
  onScrollOffset: (offsetY: number) => void;
  // Hand to the scrollable's onScrollEndDrag to fire the iOS trigger.
  onScrollEndDrag: () => void;
  // Applied as translateY on the view wrapping the scrollable.
  pullShift: Animated.Value;
  // Render next to the scrollable. Already wired to the loader and the glide
  // home that follows it.
  loader: React.ReactElement;
}

// A queued batch has its own drag. Report unresisted travel while the
// list measures its prepend, even after the scroll offset becomes positive.
type StartAbove = () =>
  | ((travel: number, released?: boolean, settled?: boolean) => void)
  | undefined;

export function usePullToRefresh({
  edge,
  failed,
  onPullAbove,
  onRefresh,
  onReverseDrag,
  offsetTop,
  refreshing,
  scrollOffset,
  translucent = false,
  updatedMessage = "Feed updated",
}: {
  // The refresh that just finished failed: the pill says so.
  failed: boolean;
  edge?: EdgePreview;
  onPullAbove?: StartAbove;
  onRefresh: () => void;
  onReverseDrag?: (distance: number) => void;
  // Where the chip rests. Screens that start under a notch or punch-hole pass
  // their safe-area inset here so the pill is never parked in the cutout.
  offsetTop?: number;
  refreshing: boolean;
  // UI-thread lists supply their authoritative offset, including restored positions.
  scrollOffset?: Pick<SharedValue<number>, "get">;
  // Set on screens where the chip drops over imagery rather than over the flat
  // page background, so what is behind it shows through.
  translucent?: boolean;
  // The pill's text. Defaults to the feed's, since that is the common case.
  updatedMessage?: string;
}): PullToRefresh {
  // oxlint-disable-next-line react/hook-use-state -- single stable Animated.Value created once; no setter is ever needed
  const [pullShift] = useState(() => new Animated.Value(0));
  const pullRef = useRef(0);
  // Pull distance writes here without re-rendering the list; PullLoader owns
  // the progress state and registers its setter through this ref.
  const pullUpdateRef = useRef<((distance: number) => void) | null>(null);
  // The Android pan reads both through refs, since it is built once.
  const scrollOffsetRef = useRef(0);
  const refreshingRef = useRef(refreshing);
  const refreshRef = useRef(onRefresh);
  const aboveRef = useRef(onPullAbove);
  const releasedBounce = useRef(false);
  const bounceAbove = useRef<ReturnType<StartAbove>>(undefined);
  // Crossing the top edge changes pull eligibility, but must never replace
  // the recognizer that currently owns the native scroll/fling.
  const nativeScroll = useMemo(() => createNativeScrollGesture(), []);

  // The gesture is built once, so it cannot close over these directly. An
  // effect mirrors them into refs, which is safe here precisely because the
  // gesture only reads them from a touch handler: effects have already run by
  // the time a pull can start.
  useEffect(() => {
    refreshingRef.current = refreshing;
  }, [refreshing]);
  useEffect(() => {
    refreshRef.current = onRefresh;
    aboveRef.current = onPullAbove;
  }, [onRefresh, onPullAbove]);

  const gestures = useMemo(
    () =>
      // oxlint-disable-next-line react/refs -- gesture creation retains refs for touch callbacks, never reads them during render
      createPullGestures({
        aboveRef,
        edge,
        enabled: Platform.OS === "android",
        nativeScroll,
        onReverseDrag,
        pullRef,
        pullShift,
        pullUpdateRef,
        refreshRef,
        refreshingRef,
        scrollOffset,
        scrollOffsetRef,
      }),
    [
      aboveRef,
      edge,
      nativeScroll,
      onReverseDrag,
      pullRef,
      pullShift,
      pullUpdateRef,
      refreshRef,
      refreshingRef,
      scrollOffsetRef,
      scrollOffset,
    ]
  );

  // iOS: the native bounce carries the distance, so the scroll handler is the
  // pull handler. Progress stays local to PullLoader via the ref: no
  // re-render.
  const onScrollOffset = useCallback(
    (offsetY: number) => {
      scrollOffsetRef.current = offsetY;
      if (Platform.OS !== "ios") {
        return;
      }
      // Negative offsets continue after release while UIKit springs back.
      // Those samples cannot acquire a second preview or cancel its commit.
      if (offsetY >= 0) {
        releasedBounce.current = false;
      }
      if (!refreshing && !releasedBounce.current && offsetY < 0) {
        const distance = -offsetY;
        if (distance > SHOW_SLIP && !bounceAbove.current) {
          bounceAbove.current = aboveRef.current?.();
        }
        if (bounceAbove.current) {
          bounceAbove.current(distance);
          pullRef.current = distance;
          return;
        }
        if (Math.abs(distance - pullRef.current) > 1) {
          pullRef.current = distance;
          pullUpdateRef.current?.(distance);
        }
      } else if (pullRef.current > 0) {
        bounceAbove.current?.(0, true);
        bounceAbove.current = undefined;
        pullRef.current = 0;
        pullUpdateRef.current?.(0);
      }
    },
    [pullRef, pullUpdateRef, refreshing, scrollOffsetRef]
  );
  const onScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      onScrollOffset(event.nativeEvent.contentOffset.y);
    },
    [onScrollOffset]
  );

  const onScrollEndDrag = useCallback(() => {
    if (Platform.OS !== "ios") {
      return;
    }
    if (
      !refreshing &&
      !bounceAbove.current &&
      pullRef.current > PULL_THRESHOLD
    ) {
      refreshRef.current();
    }
    releasedBounce.current = pullRef.current > 0;
    bounceAbove.current?.(refreshing ? 0 : pullRef.current, true);
    bounceAbove.current = undefined;
    pullRef.current = 0;
    pullUpdateRef.current?.(0);
  }, [pullRef, pullUpdateRef, refreshing]);

  // Fired as the loader starts sliding away, so the list glides home with it.
  // Same duration as the chip's exit: they are one motion, and the list used to
  // outlive the chip by 60ms, which read as the list dragging behind the pill.
  const onSettle = useCallback(() => {
    Animated.timing(pullShift, {
      duration: REFRESH_TIMING.chipExit,
      easing: Easing.bezier(0.32, 0.72, 0, 1),
      toValue: 0,
      useNativeDriver: Platform.OS !== "web",
    }).start();
  }, [pullShift]);

  const loader = useMemo(
    () => (
      <PullLoader
        failed={failed}
        message={updatedMessage}
        offsetTop={offsetTop}
        onSettle={onSettle}
        refreshing={refreshing}
        registerUpdate={pullUpdateRef}
        translucent={translucent}
      />
    ),
    [
      failed,
      offsetTop,
      onSettle,
      pullUpdateRef,
      refreshing,
      translucent,
      updatedMessage,
    ]
  );

  return {
    gesture: gestures.pull,
    loader,
    nativeScrollGesture: gestures.nativeScroll,
    onHeadReached: gestures.onHeadReached,
    onScroll,
    onScrollEndDrag,
    onScrollOffset,
    pullShift,
  };
}
