import { createContext, useContext, useMemo } from "react";
import type { ReactElement } from "react";
import { Gesture, GestureDetector } from "react-native-gesture-handler";

export const SwipeContext = createContext<ReturnType<
  typeof Gesture.Pan
> | null>(null);

// The pager already arbitrates horizontal drags with nested media scrollers.
// Pass the drawer's UI-thread callbacks to it instead of adding a competing pan.
export const PagerSidebarContext = createContext<{
  begin: () => void;
  update: (distance: number) => void;
  finish: (distance: number, velocity: number, success: boolean) => void;
} | null>(null);

// Each list has its own native recognizer. It gets first refusal on a drag
// even when the first or last card is aligned with the edge of the screen.
export function HorizontalScroll({ children }: { children: ReactElement }) {
  const swipe = useContext(SwipeContext);
  const scroll = useMemo(() => {
    // oxlint-disable-next-line react/capitalized-calls -- Gesture.Native creates a recognizer.
    const native = Gesture.Native();
    return swipe ? native.blocksExternalGesture(swipe) : native;
  }, [swipe]);
  return <GestureDetector gesture={scroll}>{children}</GestureDetector>;
}
