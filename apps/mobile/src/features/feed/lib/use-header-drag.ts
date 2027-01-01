import { useEffect, useRef } from "react";
import type { NativeScrollEvent, NativeSyntheticEvent } from "react-native";

import {
  advanceOwnedHeader,
  FEED_HIDE_AFTER,
  nextFeedMotion,
  setHeaderHidden,
} from "./header-visibility";
import type { FeedMotion } from "./header-visibility";

export function useHeaderDrag(active: boolean, hideAfter = FEED_HIDE_AFTER) {
  const state = useRef({ baseline: 0, hidden: false });
  const motion = useRef<FeedMotion>("idle");
  const revealed = useRef(false);
  useEffect(() => {
    motion.current = "idle";
    state.current = { baseline: 0, hidden: false };
    revealed.current = false;
    if (active) {
      setHeaderHidden(false);
    }
  }, [active]);
  return {
    events: {
      onScrollBeginDrag(event: NativeSyntheticEvent<NativeScrollEvent>) {
        motion.current = "drag";
        revealed.current = false;
        state.current.baseline = Math.max(0, event.nativeEvent.contentOffset.y);
      },
      onMomentumScrollBegin() {
        motion.current = nextFeedMotion(motion.current, "beginMomentum");
      },
      onMomentumScrollEnd() {
        motion.current = nextFeedMotion(motion.current, "endMomentum");
      },
    },
    end() {
      motion.current = nextFeedMotion(motion.current, "endDrag");
    },
    scroll(offset: number) {
      if (!active) {
        return;
      }
      const before = state.current.hidden;
      revealed.current = advanceOwnedHeader(
        state.current,
        offset,
        hideAfter,
        motion.current,
        revealed.current
      );
      if (before !== state.current.hidden) {
        setHeaderHidden(state.current.hidden);
      }
    },
  };
}
