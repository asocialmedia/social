import { BUBBLE_MOTION } from "@asm/messages";
import type { ReactNode } from "react";
import { useEffect } from "react";
import Animated, {
  cancelAnimation,
  Easing,
  ReduceMotion,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withSequence,
  withTiming,
} from "react-native-reanimated";

export function SoftSnapBubble({ children }: { children: ReactNode }) {
  const reducedMotion = useReducedMotion();
  const offset = useSharedValue(reducedMotion ? 0 : 7);
  const scale = useSharedValue(reducedMotion ? 1 : 0.94);
  useEffect(() => {
    if (reducedMotion) {
      return;
    }
    const intoPlace = { duration: 116, easing: Easing.out(Easing.cubic) };
    const settle = { duration: 54, easing: Easing.out(Easing.quad) };
    offset.value = withSequence(
      withTiming(-2, intoPlace),
      withTiming(0, settle)
    );
    scale.value = withSequence(
      withTiming(1.026, intoPlace),
      withTiming(1, settle)
    );
    return () => {
      cancelAnimation(offset);
      cancelAnimation(scale);
    };
  }, [offset, reducedMotion, scale]);
  const motion = useAnimatedStyle(() => ({
    transformOrigin: "bottom right",
    transform: [{ translateY: offset.value }, { scale: scale.value }],
  }));
  return <Animated.View style={motion}>{children}</Animated.View>;
}

// oxlint-disable react/immutability -- Shared values are UI-thread animation handles.
export function MessageBubbleEntrance({
  children,
  mine,
  media = false,
}: {
  children: ReactNode;
  mine: boolean;
  media?: boolean;
}) {
  const reducedMotion = useReducedMotion();
  const progress = useSharedValue(reducedMotion ? 1 : 0);
  const opacity = useSharedValue(reducedMotion ? 1 : 0.3);
  useEffect(() => {
    const motion = BUBBLE_MOTION[mine ? "outgoing" : "incoming"];
    progress.value = withSpring(1, {
      damping: motion.damping,
      energyThreshold: 1e-6,
      mass: motion.mass,
      reduceMotion: ReduceMotion.System,
      stiffness: motion.stiffness,
    });
    opacity.value = withTiming(1, {
      duration: 130,
      reduceMotion: ReduceMotion.System,
    });
    return () => {
      cancelAnimation(progress);
      cancelAnimation(opacity);
    };
  }, [mine, opacity, progress]);
  const motionStyle = useAnimatedStyle(() => {
    const motion = BUBBLE_MOTION[mine ? "outgoing" : "incoming"];
    return {
      opacity: opacity.value,
      transform: [
        { translateX: (1 - progress.value) * motion.x },
        { translateY: (1 - progress.value) * motion.y },
      ],
    };
  });
  const materialStyle = useAnimatedStyle(() => {
    const motion = BUBBLE_MOTION[mine ? "outgoing" : "incoming"];
    return {
      transform: [
        {
          scaleX:
            1 - (1 - progress.value) * (1 - (media ? 0.96 : motion.scaleX)),
        },
        {
          scaleY:
            1 - (1 - progress.value) * (1 - (media ? 0.94 : motion.scaleY)),
        },
      ],
    };
  });
  return (
    <Animated.View style={motionStyle}>
      <Animated.View
        style={[
          { transformOrigin: mine ? "bottom right" : "bottom left" },
          materialStyle,
        ]}
      >
        {children}
      </Animated.View>
    </Animated.View>
  );
}
