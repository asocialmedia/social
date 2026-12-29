import { createContext, useContext, useMemo } from "react";
import type { ReactElement } from "react";
import { Gesture, GestureDetector } from "react-native-gesture-handler";

export const SwipeContext = createContext<ReturnType<
  typeof Gesture.Pan
> | null>(null);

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
