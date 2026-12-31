import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import {
  PanResponder,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import type { LayoutChangeEvent } from "react-native";
import Animated, {
  createAnimatedComponent,
  Easing,
  useAnimatedProps,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated";
import Svg, { Path } from "react-native-svg";

import {
  ORANGE_BUTTON_SHADOWS,
  ORANGE_GRADIENT,
  ORANGE_PRESSED_GRADIENT,
} from "../button";
import { STATE_ICONS } from "./icons";
import {
  clamp,
  resolvePlacement,
  SWIPE_DISMISS_DISTANCE,
  SWIPE_MAX_TRANSLATE,
} from "./internal";
import { alignToast, toastFrame, toastOutline, toastTransform } from "./layout";
import { isTimedDuration } from "./store";
import type { ToastRecord } from "./store";
import {
  BADGE_ICON_SIZE,
  BADGE_SIZE,
  BADGE_TOP_COLOR,
  CONTENT_REVEAL_RATIO,
  DEFAULT_FILL,
  DEFAULT_ROUNDNESS,
  DESCRIPTION_COLOR,
  GOOEY_DURATION_MS,
  GOOEY_EASE,
  OUTER_SHADOW,
  STATE_TONES,
  TITLE_COLOR,
  TOAST_HEIGHT,
  TOAST_WIDTH,
  toneAlpha,
  TRACK_TINT_RATIO,
} from "./theme";
import type { ToastRenderable, ToastState } from "./types";
import { remainingTime } from "./viewport";

const AnimatedPath = createAnimatedComponent(Path);

export interface GooeyToastProps {
  onPressIn: () => void;
  onPressOut: () => void;
  onDismiss: (id: string) => void;
  progress?: number;
  paused?: boolean;
  record: ToastRecord;
}

const timing = {
  duration: GOOEY_DURATION_MS,
  easing: Easing.bezier(...GOOEY_EASE),
};

function resolveNode(input: ToastRenderable): ReactNode {
  const value = typeof input === "function" ? input() : input;
  if (typeof value === "string" || typeof value === "number") {
    return String(value).trim() ? String(value) : null;
  }
  return typeof value === "boolean" ? null : (value ?? null);
}

function Badge({ state }: { state: ToastState }) {
  const Icon = STATE_ICONS[state];
  const spin = useSharedValue(0);
  useEffect(() => {
    if (state === "loading") {
      spin.set(
        withRepeat(
          withTiming(360, { duration: 1000, easing: Easing.linear }),
          -1
        )
      );
    }
    return () => spin.set(0);
  }, [spin, state]);
  const rotation = useAnimatedStyle(() => ({
    transform: [{ rotate: `${spin.value}deg` }],
  }));
  return (
    <Animated.View
      style={[styles.badge, state === "error" && styles.errorBadge, rotation]}
    >
      <Icon color="#ffffff" size={BADGE_ICON_SIZE} />
    </Animated.View>
  );
}

function Progress({
  paused,
  progress,
  record,
}: Pick<GooeyToastProps, "paused" | "progress" | "record">) {
  const ratio = useSharedValue(1);
  useEffect(() => {
    if (progress !== undefined) {
      ratio.set(clamp(progress, 0, 1));
      return;
    }
    const remaining = remainingTime(record);
    ratio.set(remaining / (record.duration || 1));
    if (!paused) {
      ratio.set(withTiming(0, { duration: remaining, easing: Easing.linear }));
    }
  }, [paused, progress, ratio, record]);
  const style = useAnimatedStyle(() => ({
    transform: [{ scaleX: ratio.value }],
  }));
  return (
    <Animated.View
      style={[
        styles.progress,
        { backgroundColor: toneAlpha(STATE_TONES[record.state], 0.72) },
        style,
      ]}
    />
  );
}

function useExpansion(record: ToastRecord, canExpand: boolean) {
  const [expanded, setExpanded] = useState(false);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const cancel = useCallback(() => {
    for (const timer of timers.current) {
      clearTimeout(timer);
    }
    timers.current = [];
  }, []);
  useEffect(() => {
    const { autoExpandDelayMs, autoCollapseDelayMs } = record;
    if (canExpand && autoExpandDelayMs !== undefined) {
      timers.current.push(
        setTimeout(() => setExpanded(true), autoExpandDelayMs)
      );
      if (!record.button && autoCollapseDelayMs !== undefined) {
        timers.current.push(
          setTimeout(() => setExpanded(false), autoCollapseDelayMs)
        );
      }
    }
    return cancel;
  }, [record, canExpand, cancel]);
  return { cancel, expanded: canExpand && expanded, setExpanded };
}

export function GooeyToast({
  onDismiss,
  onPressIn,
  onPressOut,
  progress,
  paused = false,
  record,
}: GooeyToastProps) {
  const {
    button,
    fill = DEFAULT_FILL,
    height: pillHeight = TOAST_HEIGHT,
    id,
    roundness = DEFAULT_ROUNDNESS,
    state,
    title = state,
    width = TOAST_WIDTH,
  } = record;
  const { fontScale } = useWindowDimensions();
  const height = Math.max(pillHeight, Math.ceil(fontScale * 22 + 20));
  const description = useMemo(
    () => resolveNode(record.description),
    [record.description]
  );
  const icon = useMemo(() => resolveNode(record.icon), [record.icon]);
  const badge =
    typeof icon === "string" ? <Text style={styles.icon}>{icon}</Text> : icon;
  const handleAction = () => {
    onDismiss(id);
    button?.onClick();
  };
  const { align, edge } = resolvePlacement(record.position);
  const top = edge === "top";
  const tone = STATE_TONES[state];
  const hasBody = description !== null || Boolean(button);
  const canExpand = hasBody && state !== "loading" && !record.exiting;
  const { cancel, expanded, setExpanded } = useExpansion(record, canExpand);

  const entry = useSharedValue(0);
  const open = useSharedValue(0);
  const drag = useSharedValue(0);
  const measured = useSharedValue(0);
  const headerWidth = useSharedValue(0);
  const measureHeader = useCallback(
    (event: LayoutChangeEvent) => {
      headerWidth.set(Math.ceil(event.nativeEvent.layout.width));
    },
    [headerWidth]
  );
  const container = useSharedValue(width);
  const measureContainer = useCallback(
    (event: LayoutChangeEvent) => {
      container.set(event.nativeEvent.layout.width);
    },
    [container]
  );
  const measureBody = useCallback(
    (event: LayoutChangeEvent) => {
      measured.set(event.nativeEvent.layout.height);
    },
    [measured]
  );

  useEffect(() => {
    entry.set(
      withTiming(record.exiting ? 0 : 1, {
        ...timing,
        duration: GOOEY_DURATION_MS * 0.8,
      })
    );
  }, [entry, record.exiting]);
  useEffect(() => {
    open.set(withTiming(expanded ? 1 : 0, timing));
  }, [expanded, open]);

  const frame = useDerivedValue(() =>
    toastFrame(open.value, measured.value, height)
  );
  const outline = useAnimatedProps(() => ({
    d: toastOutline(
      container.value,
      headerWidth.value,
      align,
      frame.value,
      open.value,
      roundness
    ),
  }));
  const stackStyle = useAnimatedStyle(() => ({
    height: frame.value.height,
    opacity: headerWidth.value > 0 ? entry.value : 0,
    transform: toastTransform(entry.value, drag.value, top),
  }));
  const bodyStyle = useAnimatedStyle(() => ({
    ...(top
      ? { top: frame.value.bodyInset }
      : { bottom: frame.value.bodyInset }),
    height: frame.value.bodyHeight,
    opacity: Math.max(
      0,
      (open.value - CONTENT_REVEAL_RATIO) / (1 - CONTENT_REVEAL_RATIO)
    ),
  }));

  const panResponder = useMemo(() => {
    const reset = () => drag.set(withTiming(0, { ...timing, duration: 150 }));
    return PanResponder.create({
      onMoveShouldSetPanResponderCapture: (_, { dx, dy }) =>
        !record.exiting && Math.abs(dy) > 5 && Math.abs(dy) > Math.abs(dx),
      onPanResponderMove: (_, { dy }) =>
        drag.set(clamp(dy, -SWIPE_MAX_TRANSLATE, SWIPE_MAX_TRANSLATE)),
      onPanResponderRelease: (_, { dy }) => {
        if (Math.abs(dy) >= SWIPE_DISMISS_DISTANCE) {
          onDismiss(id);
        } else {
          reset();
        }
      },
      onPanResponderTerminate: reset,
    });
  }, [drag, id, onDismiss, record.exiting]);

  const showProgress =
    record.timeoutIndicator &&
    isTimedDuration(record.duration) &&
    !record.exiting;
  return (
    <Animated.View
      accessibilityLiveRegion="polite"
      onLayout={measureContainer}
      onTouchCancel={onPressOut}
      onTouchEnd={onPressOut}
      onTouchStart={onPressIn}
      pointerEvents={record.exiting ? "none" : "box-none"}
      style={[
        styles.root,
        {
          width,
          alignItems: alignToast(align),
          justifyContent: top ? "flex-start" : "flex-end",
        },
        stackStyle,
      ]}
      {...panResponder.panHandlers}
    >
      <View pointerEvents="none" style={styles.shadow}>
        <View style={styles.canvas}>
          <Svg
            width="100%"
            height="100%"
            style={top ? styles.mirrored : undefined}
          >
            <AnimatedPath animatedProps={outline} fill={fill} />
          </Svg>
        </View>
      </View>
      {hasBody ? (
        <Animated.View
          accessibilityElementsHidden={!expanded}
          importantForAccessibility={expanded ? "auto" : "no-hide-descendants"}
          pointerEvents={expanded ? "auto" : "none"}
          style={[styles.body, bodyStyle]}
        >
          <View style={styles.clip}>
            <View
              onLayout={measureBody}
              style={[
                styles.content,
                top ? styles.bottom : styles.top,
                button && styles.actionRow,
              ]}
            >
              {description !== null && (
                <View style={button ? styles.message : undefined}>
                  {typeof description === "string" ? (
                    <Text
                      allowFontScaling={fontScale >= 1}
                      style={[
                        styles.description,
                        state === "error" && styles.errorDescription,
                      ]}
                    >
                      {description}
                    </Text>
                  ) : (
                    description
                  )}
                </View>
              )}
              {button ? (
                <Pressable
                  accessibilityRole="button"
                  hitSlop={6}
                  onPress={handleAction}
                  style={({ pressed }) => [
                    styles.action,
                    pressed && styles.actionPressed,
                  ]}
                >
                  <Text
                    allowFontScaling={fontScale >= 1}
                    style={styles.actionText}
                  >
                    {button.title}
                  </Text>
                </Pressable>
              ) : null}
            </View>
          </View>
        </Animated.View>
      ) : null}
      <Pressable
        accessibilityLabel={title}
        onLayout={measureHeader}
        accessibilityRole={canExpand ? "button" : "alert"}
        accessibilityState={canExpand ? { expanded } : undefined}
        onPressIn={() => {
          cancel();
          setExpanded(canExpand);
        }}
        onPressOut={() => setExpanded(Boolean(button))}
        style={[styles.header, { height, minWidth: height }]}
      >
        {badge ?? <Badge state={state} />}
        <Text
          allowFontScaling={fontScale >= 1}
          numberOfLines={1}
          style={styles.title}
        >
          {title}
        </Text>
        {showProgress ? (
          <View
            pointerEvents="none"
            style={[
              styles.track,
              { backgroundColor: toneAlpha(tone, TRACK_TINT_RATIO) },
            ]}
          >
            <Progress paused={paused} progress={progress} record={record} />
          </View>
        ) : null}
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  actionRow: {
    alignItems: "center",
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "flex-end",
    paddingTop: 11,
    paddingBottom: 11,
  },
  message: { flexGrow: 1, flexShrink: 1, flexBasis: 120 },
  action: {
    alignItems: "center",
    backgroundColor: ORANGE_GRADIENT[1],
    backgroundImage: `linear-gradient(to bottom, ${ORANGE_GRADIENT.join(", ")})`,
    boxShadow: ORANGE_BUTTON_SHADOWS,
    borderRadius: 9999,
    maxWidth: "100%",
    minHeight: 32,
    justifyContent: "center",
    paddingHorizontal: 15,
    paddingVertical: 5,
  },
  actionPressed: {
    backgroundImage: `linear-gradient(to bottom, ${ORANGE_PRESSED_GRADIENT.join(", ")})`,
    transform: [{ translateY: 1 }],
  },
  actionText: {
    color: "#fff",
    fontFamily: "SofiaProBold",
    fontSize: 13,
    textShadowColor: "rgba(0, 0, 0, 0.22)",
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 1,
  },
  badge: {
    alignItems: "center",
    backgroundColor: BADGE_TOP_COLOR,
    borderRadius: BADGE_SIZE / 2,
    height: BADGE_SIZE,
    justifyContent: "center",
    width: BADGE_SIZE,
  },
  errorBadge: { backgroundColor: "#d73b47" },
  body: { position: "absolute", left: 0, right: 0 },
  bottom: { bottom: 0 },
  clip: { flex: 1, overflow: "hidden" },
  content: {
    position: "absolute",
    left: 0,
    right: 0,
    gap: 12,
    paddingBottom: 15,
    paddingHorizontal: 14,
    paddingTop: 14,
  },
  description: {
    color: DESCRIPTION_COLOR,
    fontFamily: "SofiaProReg",
    fontSize: 14,
    lineHeight: 22,
  },
  errorDescription: { color: "#ffdbde" },
  header: {
    alignItems: "center",
    flexDirection: "row",
    gap: 8,
    maxWidth: "100%",
    paddingLeft: 16,
    paddingRight: 18,
  },
  icon: { color: "#fff", fontFamily: "SofiaProBold", fontSize: 12 },
  canvas: { flex: 1 },
  mirrored: { transform: [{ scaleY: -1 }] },
  progress: {
    borderRadius: 9999,
    height: 2,
    transformOrigin: "left",
    width: "100%",
  },
  root: { maxWidth: "100%" },
  shadow: {
    position: "absolute",
    left: -40,
    right: -40,
    top: -40,
    bottom: -40,
    padding: 40,
    ...Platform.select({
      android: { filter: OUTER_SHADOW },
      ios: {
        shadowColor: "#000",
        shadowOpacity: 0.4,
        shadowOffset: { width: 0, height: 10 },
        shadowRadius: 13,
      },
    }),
  },
  title: {
    color: TITLE_COLOR,
    flexShrink: 1,
    fontFamily: "SofiaProBold",
    fontSize: 14,
  },
  top: { top: 0 },
  track: {
    borderRadius: 9999,
    bottom: 6,
    height: 2,
    left: 12,
    overflow: "hidden",
    position: "absolute",
    right: 12,
  },
});
