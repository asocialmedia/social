import { useEffect, useEffectEvent } from "react";
import type { ReactNode } from "react";
import { View } from "react-native";
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

// Only mounted while open or folding away. The inner view measures its natural
// height even when the outer clip is still closed or replies replace a skeleton.
// Reserve the widest focus ring inside the animated clip without moving the content.
const FOCUS_RING = 4;
export function InlineEddies({
  children,
  open,
  onClosed,
}: {
  children: ReactNode;
  open: boolean;
  onClosed: () => void;
}) {
  const height = useSharedValue(0);
  const progress = useSharedValue(0);
  const finishClose = useEffectEvent(onClosed);
  useEffect(() => {
    const closed = () => finishClose();
    progress.set(
      withTiming(
        open ? 1 : 0,
        {
          duration: open ? 245 : 165,
          easing: open ? Easing.out(Easing.cubic) : Easing.inOut(Easing.quad),
        },
        (finished) => {
          if (finished && !open) {
            scheduleOnRN(closed);
          }
        }
      )
    );
  }, [open, progress]);
  const clip = useAnimatedStyle(() => ({
    height: height.get() * progress.get(),
    opacity: Math.min(1, progress.get() * 2),
    overflow: "hidden",
    marginHorizontal: -FOCUS_RING,
  }));
  return (
    <Animated.View
      style={clip}
      pointerEvents={open ? "auto" : "none"}
      accessibilityElementsHidden={!open}
      importantForAccessibility={open ? "auto" : "no-hide-descendants"}
    >
      <View
        style={{
          position: "absolute",
          left: FOCUS_RING,
          right: FOCUS_RING,
          top: 0,
        }}
        onLayout={({ nativeEvent }) => {
          const next = nativeEvent.layout.height;
          height.set(
            height.get() === 0
              ? next
              : withTiming(next, {
                  duration: 180,
                  easing: Easing.out(Easing.cubic),
                })
          );
        }}
      >
        {children}
      </View>
    </Animated.View>
  );
}
