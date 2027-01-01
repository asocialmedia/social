import {
  SIDEBAR_SWIPE_EDGE,
  SIDEBAR_SWIPE_LOCK,
  SIDEBAR_VERTICAL_LIMIT,
  sidebarSwipeDirection,
  sidebarSwipeProgress,
  shouldCommitSidebarSwipe,
} from "@asm/ui/lib/sidebar-swipe";
import type { SidebarSide } from "@asm/ui/lib/sidebar-swipe";
import { useFocusEffect } from "expo-router";
import type { ReactNode } from "react";
import {
  useContext,
  useMemo,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  ActivityIndicator,
  BackHandler,
  Keyboard,
  Platform,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

import { sidebarRevealLayout } from "@/lib/interaction/sidebar-reveal";
import { mobileMark } from "@/lib/lifecycle/mobile-performance";
import { useAppTheme } from "@/theme";

import { PagerSidebarContext, SwipeContext } from "./horizontal-scroll";
import {
  RightSidebarOpenContext,
  SidebarMotionContext,
  SidebarOpenContext,
} from "./sidebar-motion";

const PAGE_RADIUS = 40;
const OUTER_EDGE = StyleSheet.hairlineWidth;

export function useSidebarBack(open: boolean, onBack: () => void) {
  const hostOpen = useContext(SidebarOpenContext);
  const active = open && hostOpen;
  useFocusEffect(
    useCallback(() => {
      if (!active) {
        return;
      }
      const subscription = BackHandler.addEventListener(
        "hardwareBackPress",
        () => {
          onBack();
          return true;
        }
      );
      return () => subscription.remove();
    }, [active, onBack])
  );
}

export { HorizontalScroll as SidebarHorizontalScroll } from "./horizontal-scroll";

export function SidebarReveal({
  children,
  open,
  side,
  sidebar,
  placeholder,
  onOpenChange,
  enabled = true,
  preload = false,
  openFromPager = false,
}: {
  children: ReactNode;
  open: boolean;
  side: SidebarSide;
  sidebar: ReactNode;
  placeholder?: ReactNode;
  onOpenChange: (open: boolean) => void;
  enabled?: boolean;
  preload?: boolean;
  openFromPager?: boolean;
}) {
  const { theme, isDark } = useAppTheme();
  const { width } = useWindowDimensions();
  const { drawerWidth, translateX, scale } = sidebarRevealLayout(width, side);
  const progress = useSharedValue(0);
  const dragging = useSharedValue(false);
  const reduceMotion = useReducedMotion();
  const [phase, setPhase] = useState<"closed" | "moving" | "open">("closed");
  const openRef = useRef(open);
  const preloadRef = useRef(preload);
  const onOpenChangeRef = useRef(onOpenChange);
  useEffect(() => {
    openRef.current = open;
  }, [open]);
  useEffect(() => {
    preloadRef.current = preload;
  }, [preload]);
  useEffect(() => {
    onOpenChangeRef.current = onOpenChange;
  }, [onOpenChange]);
  const notifyOpenChange = onOpenChange;
  const active = open || phase !== "closed";
  const cacheFeed = !reduceMotion && phase === "moving";
  // The first slide paints a lightweight shell. Keep populated drawers intact
  // through the closing gesture, including a reversal or a cancelled swipe.
  const [populated, setPopulated] = useState(false);
  if (!preload && phase === "open" && !populated) {
    setPopulated(true);
  }
  useEffect(() => {
    if (active || !populated || preload) {
      return;
    }
    const timer = setTimeout(() => setPopulated(false), 650);
    return () => clearTimeout(timer);
  }, [active, populated, preload]);
  const handleClose = useCallback(() => {
    if (openRef.current) {
      onOpenChangeRef.current(false);
    }
  }, []);
  useEffect(() => {
    if (active) {
      mobileMark(`drawer.${phase}`, { side });
    }
  }, [active, phase, side]);
  // Android can draw the two spread shadows as hard bands on a transformed page.
  const shadow = Platform.select({
    android: { elevation: isDark ? 24 : 14, shadowColor: "#000000" },
    default: {
      boxShadow: isDark
        ? "0 0 48px 8px rgba(0,0,0,0.65), 0 0 14px 2px rgba(0,0,0,0.6)"
        : "0 0 48px 5px rgba(0,0,0,0.18), 0 0 12px rgba(0,0,0,0.15)",
    },
  });

  if (
    !reduceMotion &&
    ((open && phase === "closed") || (!open && phase === "open"))
  ) {
    setPhase("moving");
  }
  if (
    reduceMotion &&
    ((open && phase !== "open") || (!open && phase !== "closed"))
  ) {
    setPhase(open ? "open" : "closed");
  }

  const settle = useCallback(
    (target: boolean) => {
      "worklet";
      if (reduceMotion) {
        cancelAnimation(progress);
        progress.set(target ? 1 : 0);
        scheduleOnRN(setPhase, target ? "open" : "closed");
        return;
      }
      progress.set(
        withTiming(
          target ? 1 : 0,
          {
            duration: 280,
            easing: Easing.bezier(0.22, 1, 0.36, 1),
          },
          (finished) => {
            if (finished) {
              scheduleOnRN(setPhase, target ? "open" : "closed");
            }
          }
        )
      );
    },
    [progress, reduceMotion]
  );

  const settledOpenRef = useRef(open);
  useEffect(() => {
    const changed = settledOpenRef.current !== open;
    settledOpenRef.current = open;
    if (changed) {
      // An external open/close (such as Back pressed mid-drag) takes ownership
      // so the cancelled gesture finalizer cannot reverse it.
      dragging.set(false);
    }
    if (open) {
      Keyboard.dismiss();
    }
    if (changed || !dragging.get()) {
      settle(open);
    }
  }, [dragging, open, settle]);

  useFocusEffect(
    useCallback(
      () => () => {
        // Navigating away while a drawer is closing would otherwise keep a
        // competing slide animation and hardware layer alive behind the push.
        dragging.set(false);
        cancelAnimation(progress);
        if (!openRef.current) {
          progress.set(0);
          setPhase("closed");
          if (!preloadRef.current) {
            setPopulated(false);
          }
        }
      },
      [dragging, progress]
    )
  );

  const drag = useMemo(
    () => ({
      begin: () => {
        "worklet";
        dragging.set(true);
        cancelAnimation(progress);
        if (!reduceMotion) {
          scheduleOnRN(setPhase, "moving");
        }
      },
      update: (distance: number) => {
        "worklet";
        if (!reduceMotion) {
          progress.set(sidebarSwipeProgress(open, distance, drawerWidth));
        }
      },
      finish: (distance: number, velocity: number, success: boolean) => {
        "worklet";
        if (!dragging.get()) {
          return;
        }
        dragging.set(false);
        if (
          success &&
          shouldCommitSidebarSwipe(distance, velocity, drawerWidth)
        ) {
          scheduleOnRN(notifyOpenChange, !open);
        } else {
          settle(open);
        }
      },
    }),
    [
      dragging,
      drawerWidth,
      notifyOpenChange,
      open,
      progress,
      reduceMotion,
      settle,
    ]
  );

  const swipe = useMemo(() => {
    const direction = sidebarSwipeDirection(side, open);
    // oxlint-disable-next-line react/capitalized-calls -- Gesture.Pan creates a recognizer.
    const pan = Gesture.Pan()
      .enabled(open || enabled)
      .maxPointers(1)
      .activeOffsetX(direction * SIDEBAR_SWIPE_LOCK)
      .failOffsetX(-direction * SIDEBAR_SWIPE_LOCK)
      .failOffsetY([-SIDEBAR_VERTICAL_LIMIT, SIDEBAR_VERTICAL_LIMIT])
      .onStart(() => {
        drag.begin();
      })
      .onUpdate((event) => {
        drag.update(event.translationX * direction);
      })
      .onFinalize((event, success) => {
        drag.finish(
          event.translationX * direction,
          event.velocityX * direction,
          success
        );
      });
    if (open) {
      return pan.hitSlop(0);
    }
    return pan.hitSlop(
      side === "left"
        ? { left: 0, width: SIDEBAR_SWIPE_EDGE }
        : { right: 0, width: SIDEBAR_SWIPE_EDGE }
    );
  }, [drag, enabled, open, side]);

  const pageStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: progress.get() * translateX },
      { scale: 1 - (1 - scale) * progress.get() },
    ],
  }));
  // Clip the wrapper so rounding the page never invalidates its cached contents.
  const rounding = useAnimatedStyle(() => ({
    borderRadius: PAGE_RADIUS * progress.get(),
  }));
  const veilStyle = useAnimatedStyle(() => ({ opacity: progress.get() }));
  const lipStyle = useAnimatedStyle(() => ({
    borderRadius: Math.max(0, PAGE_RADIUS * progress.get() - OUTER_EDGE),
  }));
  // A warm profile is ready for the first pixel of a pager drag, but
  // should not paint its banner and shadows behind every feed frame.
  const preloadStyle = useAnimatedStyle(() => ({
    opacity: progress.get() > 0 ? 1 : 0,
  }));
  const drawerStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: (side === "left" ? -18 : 18) * (1 - progress.get()) },
    ],
  }));

  return (
    <SwipeContext.Provider value={swipe}>
      <GestureDetector gesture={swipe}>
        <View
          className="flex-1 overflow-hidden"
          style={{ backgroundColor: theme.containerBg }}
        >
          {active || preload || populated ? (
            <Animated.View
              accessibilityViewIsModal={open}
              accessibilityElementsHidden={!open}
              importantForAccessibility={open ? "auto" : "no-hide-descendants"}
              onAccessibilityEscape={open ? handleClose : undefined}
              pointerEvents={open ? "auto" : "none"}
              style={[
                // The profile cover extends beyond the drawer under the curved
                // feed edge. Keep it mounted and avoid clipping it to a texture.
                preload && preloadStyle,
                !preload && Platform.OS !== "android" && drawerStyle,
                !active && !preload && { opacity: 0 },
                {
                  position: "absolute",
                  top: 0,
                  bottom: 0,
                  [side]: 0,
                  width: drawerWidth,
                },
              ]}
            >
              <SidebarOpenContext.Provider value={open}>
                <SidebarMotionContext.Provider value={phase === "moving"}>
                  {preload || populated
                    ? sidebar
                    : (placeholder ?? (
                        <View
                          style={{
                            flex: 1,
                            backgroundColor: theme.containerBg,
                          }}
                        >
                          <Pressable
                            accessibilityLabel="Close sidebar"
                            accessibilityRole="button"
                            onPress={handleClose}
                            style={{
                              flex: 1,
                              alignItems: "center",
                              justifyContent: "center",
                            }}
                          >
                            <ActivityIndicator color={theme.dividerText} />
                          </Pressable>
                        </View>
                      ))}
                </SidebarMotionContext.Provider>
              </SidebarOpenContext.Provider>
            </Animated.View>
          ) : null}
          <Animated.View
            style={[
              pageStyle,
              rounding,
              {
                flex: 1,
                backgroundColor: theme.backgroundAlt,
              },
              { overflow: "hidden" },
              active && shadow,
            ]}
          >
            <Animated.View
              renderToHardwareTextureAndroid={cacheFeed}
              accessibilityElementsHidden={active}
              importantForAccessibility={
                active ? "no-hide-descendants" : "auto"
              }
              pointerEvents={active ? "none" : "auto"}
              style={{ flex: 1, overflow: "hidden" }}
            >
              {side === "left" ? (
                <PagerSidebarContext.Provider
                  value={openFromPager && !open ? drag : null}
                >
                  {children}
                </PagerSidebarContext.Provider>
              ) : (
                <RightSidebarOpenContext.Provider value={open}>
                  {children}
                </RightSidebarOpenContext.Provider>
              )}
            </Animated.View>
            {active ? (
              <Animated.View
                accessibilityElementsHidden={!open}
                importantForAccessibility={
                  open ? "auto" : "no-hide-descendants"
                }
                pointerEvents={open ? "auto" : "none"}
                style={[
                  StyleSheet.absoluteFill,
                  rounding,
                  veilStyle,
                  {
                    overflow: "hidden",
                    borderWidth: OUTER_EDGE,
                    borderColor: theme.cardBorder,
                    backgroundColor: isDark
                      ? "rgba(175,180,192,0.16)"
                      : "rgba(255,255,255,0.46)",
                  },
                ]}
              >
                <Pressable
                  accessibilityLabel="Close sidebar"
                  accessibilityRole="button"
                  onPress={handleClose}
                  style={StyleSheet.absoluteFill}
                >
                  {/* A native inner stroke keeps the bevel above the tint without a full-screen inset shadow. */}
                  <Animated.View
                    pointerEvents="none"
                    style={[
                      StyleSheet.absoluteFill,
                      lipStyle,
                      { borderWidth: 1, borderColor: theme.cardInnerLip },
                    ]}
                  />
                </Pressable>
              </Animated.View>
            ) : null}
          </Animated.View>
        </View>
      </GestureDetector>
    </SwipeContext.Provider>
  );
}
