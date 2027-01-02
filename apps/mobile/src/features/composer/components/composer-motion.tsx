import type { ReactNode } from "react";
import { useLayoutEffect } from "react";
import { StyleSheet } from "react-native";
import Animated, {
  Easing,
  FadeInDown,
  FadeOut,
  LinearTransition,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";

const easing = Easing.out(Easing.cubic);
export const reveal = FadeInDown.duration(180)
  .withInitialValues({ opacity: 0, transform: [{ translateY: 8 }] })
  .easing(easing)
  .reduceMotion(ReduceMotion.System);
export const dismiss = FadeOut.duration(110).reduceMotion(ReduceMotion.System);
export const reflow = LinearTransition.duration(190)
  .easing(easing)
  .reduceMotion(ReduceMotion.System);

// Measure the tray at its natural height, independent of the animated viewport.
// This keeps the toolbar attached, including with large text and wrapped options.
export function ComposerTray({ children }: { children: ReactNode }) {
  const height = useSharedValue(0);
  const open = Boolean(children);
  useLayoutEffect(() => {
    if (!open) {
      height.set(
        withTiming(0, {
          duration: 145,
          easing,
          reduceMotion: ReduceMotion.System,
        })
      );
    }
  }, [height, open]);
  const viewport = useAnimatedStyle(() => ({ height: height.get() }));
  return (
    <Animated.View
      pointerEvents={open ? "auto" : "none"}
      style={[styles.viewport, viewport]}
    >
      {open ? (
        <Animated.View
          entering={reveal}
          exiting={dismiss}
          style={styles.content}
          onLayout={({ nativeEvent }) => {
            height.set(
              withTiming(nativeEvent.layout.height, {
                duration: 190,
                easing,
                reduceMotion: ReduceMotion.System,
              })
            );
          }}
        >
          {children}
        </Animated.View>
      ) : null}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  viewport: { marginHorizontal: -6, overflow: "hidden" },
  content: { position: "absolute", left: 6, right: 6, top: 0 },
});
