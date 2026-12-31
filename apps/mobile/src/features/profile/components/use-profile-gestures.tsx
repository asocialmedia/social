import { useCallback, useMemo } from "react";
import type { Ref } from "react";
import { ScrollView } from "react-native";
import type { ScrollViewInstance, ScrollViewProps } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import { scheduleOnRN } from "react-native-worklets";

import type { usePullToRefresh } from "@/components/feedback/use-pull-to-refresh";

type ProfilePull = ReturnType<typeof usePullToRefresh>;

// FlatList injects its ref and children into this element. Pass both to the
// actual scroll view so programmatic scrolling and pull gestures share it.
function ProfileScrollView({
  gesture,
  ...props
}: ScrollViewProps & {
  gesture: ProfilePull["nativeScrollGesture"];
  ref?: Ref<ScrollViewInstance>;
}) {
  return (
    <GestureDetector gesture={gesture}>
      <ScrollView
        showsVerticalScrollIndicator={false}
        showsHorizontalScrollIndicator={false}
        {...props}
      />
    </GestureDetector>
  );
}

export function useProfileGestures(
  pull: ProfilePull,
  onSwipeNavigate?: (direction: -1 | 1) => void
) {
  const renderScrollComponent = useCallback(
    (props: ScrollViewProps) => (
      <ProfileScrollView gesture={pull.nativeScrollGesture} {...props} />
    ),
    [pull.nativeScrollGesture]
  );
  const commitSwipe = useCallback(
    (direction: -1 | 1): void => {
      onSwipeNavigate?.(direction);
    },
    [onSwipeNavigate]
  );
  const swipeGesture = useMemo(
    () =>
      // oxlint-disable-next-line react/capitalized-calls -- Gesture.Pan is a factory, not a component
      Gesture.Pan()
        .activeOffsetX([-24, 24])
        .failOffsetY([-12, 12])
        .onEnd((event) => {
          const dx = event.translationX;
          // Gesture velocity is px/sec; old thresholds were px/ms.
          const vx = event.velocityX / 1000;
          if (dx <= -48 || vx <= -0.45) {
            scheduleOnRN(commitSwipe, 1);
          } else if (dx >= 48 || vx >= 0.45) {
            scheduleOnRN(commitSwipe, -1);
          }
        }),
    [commitSwipe]
  );

  // Pull (vertical) and swipe (horizontal) run simultaneously: direction
  // locks decide the winner natively, so a vertical pull never triggers a tab
  // switch and a horizontal swipe never starts a refresh.
  const outerGestures = useMemo(
    // oxlint-disable-next-line react/capitalized-calls -- Gesture.Simultaneous is a factory, not a component
    () => Gesture.Simultaneous(pull.gesture, swipeGesture),
    [pull.gesture, swipeGesture]
  );
  return { outerGestures, renderScrollComponent };
}
