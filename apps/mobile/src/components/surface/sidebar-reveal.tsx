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
import type { ReactNode, ReactElement } from "react";
import {
  createContext,
  useContext,
  useMemo,
  useCallback,
  useEffect,
  useState,
} from "react";
import {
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
import { useAppTheme } from "@/theme";

export function useSidebarBack(open: boolean, onBack: () => void) {
  useFocusEffect(
    useCallback(() => {
      if (!open) {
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
    }, [open, onBack])
  );
}

const SwipeContext = createContext<ReturnType<typeof Gesture.Pan> | null>(null);

// Each list has its own native recognizer. It gets first refusal on a drag
// even when the first or last card is aligned with the edge of the screen.
export function SidebarHorizontalScroll({
  children,
}: {
  children: ReactElement;
}) {
  const swipe = useContext(SwipeContext);
  const scroll = useMemo(() => {
    // oxlint-disable-next-line react/capitalized-calls -- Gesture.Native creates a recognizer.
    const native = Gesture.Native();
    return swipe ? native.blocksExternalGesture(swipe) : native;
  }, [swipe]);
  return <GestureDetector gesture={scroll}>{children}</GestureDetector>;
}

export function SidebarReveal({
  children,
  open,
  side,
  sidebar,
  onOpenChange,
  enabled = true,
}: {
  children: ReactNode;
  open: boolean;
  side: SidebarSide;
  sidebar: ReactNode;
  onOpenChange: (open: boolean) => void;
  enabled?: boolean;
}) {
  const { theme, isDark } = useAppTheme();
  const { width } = useWindowDimensions();
  const { drawerWidth, translateX, scale } = sidebarRevealLayout(width, side);
  const progress = useSharedValue(0);
  const dragging = useSharedValue(false);
  const reduceMotion = useReducedMotion();
  const [mounted, setMounted] = useState(open);
  const active = open || mounted;
  const handleClose = () => onOpenChange(false);
  // Android can draw the two spread shadows as hard bands on a transformed page.
  const shadow = Platform.select({
    android: { elevation: isDark ? 24 : 14, shadowColor: "#000000" },
    default: {
      boxShadow: isDark
        ? "0 0 48px 8px rgba(0,0,0,0.65), 0 0 14px 2px rgba(0,0,0,0.6)"
        : "0 0 48px 5px rgba(0,0,0,0.18), 0 0 12px rgba(0,0,0,0.15)",
    },
  });

  if (open && !mounted) {
    setMounted(true);
  }

  const settle = useCallback(
    (target: boolean) => {
      "worklet";
      progress.set(
        withTiming(
          target ? 1 : 0,
          {
            duration: reduceMotion ? 0 : 280,
            easing: Easing.bezier(0.22, 1, 0.36, 1),
          },
          (finished) => {
            if (finished && !target) {
              scheduleOnRN(setMounted, false);
            }
          }
        )
      );
    },
    [progress, reduceMotion]
  );

  useEffect(() => {
    if (open) {
      Keyboard.dismiss();
    }
    settle(open);
  }, [open, settle]);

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
        dragging.set(true);
        cancelAnimation(progress);
        if (!open && !reduceMotion) {
          scheduleOnRN(setMounted, true);
        }
      })
      .onUpdate((event) => {
        if (!reduceMotion) {
          progress.set(
            sidebarSwipeProgress(
              open,
              event.translationX * direction,
              drawerWidth
            )
          );
        }
      })
      .onFinalize((event, success) => {
        if (!dragging.get()) {
          return;
        }
        dragging.set(false);
        if (
          success &&
          shouldCommitSidebarSwipe(
            event.translationX * direction,
            event.velocityX * direction,
            drawerWidth
          )
        ) {
          scheduleOnRN(onOpenChange, !open);
        } else {
          settle(open);
        }
      });
    if (open) {
      return pan.hitSlop(0);
    }
    return pan.hitSlop(
      side === "left"
        ? { left: 0, width: SIDEBAR_SWIPE_EDGE }
        : { right: 0, width: SIDEBAR_SWIPE_EDGE }
    );
  }, [
    dragging,
    drawerWidth,
    enabled,
    onOpenChange,
    open,
    progress,
    reduceMotion,
    settle,
    side,
  ]);

  const pageStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: progress.get() * translateX },
      { scale: 1 - (1 - scale) * progress.get() },
    ],
  }));
  const rounding = useAnimatedStyle(() => ({
    borderRadius: 40 * progress.get(),
  }));
  const veilStyle = useAnimatedStyle(() => ({ opacity: progress.get() }));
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
          {active ? (
            <Animated.View
              accessibilityViewIsModal
              onAccessibilityEscape={handleClose}
              pointerEvents={open ? "auto" : "none"}
              style={[
                drawerStyle,
                {
                  position: "absolute",
                  top: 0,
                  bottom: 0,
                  [side]: 0,
                  width: drawerWidth,
                },
              ]}
            >
              {sidebar}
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
              active && shadow,
            ]}
          >
            <Animated.View
              accessibilityElementsHidden={active}
              importantForAccessibility={
                active ? "no-hide-descendants" : "auto"
              }
              pointerEvents={active ? "none" : "auto"}
              style={[rounding, { flex: 1, overflow: "hidden" }]}
            >
              {children}
            </Animated.View>
            {active ? (
              <Animated.View
                style={[
                  StyleSheet.absoluteFill,
                  rounding,
                  veilStyle,
                  { overflow: "hidden" },
                ]}
              >
                <Pressable
                  accessibilityLabel="Close sidebar"
                  accessibilityRole="button"
                  onPress={handleClose}
                  style={{
                    ...StyleSheet.absoluteFill,
                    borderRadius: 40,
                    borderWidth: 1,
                    borderColor: isDark
                      ? "rgba(0,0,0,0.8)"
                      : "rgba(0,0,0,0.14)",
                    backgroundColor: isDark
                      ? "rgba(175,180,192,0.16)"
                      : "rgba(255,255,255,0.46)",
                    boxShadow: isDark
                      ? "inset 0 0 0 1px rgba(255,255,255,0.32), inset 0 2px 5px rgba(255,255,255,0.12)"
                      : "inset 0 0 0 1px rgba(255,255,255,0.9)",
                  }}
                />
              </Animated.View>
            ) : null}
          </Animated.View>
        </View>
      </GestureDetector>
    </SwipeContext.Provider>
  );
}
