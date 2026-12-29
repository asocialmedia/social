import { expect, mock, test } from "bun:test";

import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const blocksExternalGesture = mock();
const pan = {};
mock.module("react-native-gesture-handler", () => ({
  Gesture: { Native: () => ({ blocksExternalGesture }), Pan: () => pan },
  GestureDetector: ({ children }: { children: ReactNode }) => children,
}));

const { Gesture } = await import("react-native-gesture-handler");
const { HorizontalScroll, SwipeContext } = await import("./horizontal-scroll");

test("a rail blocks its nearest swipe gesture and also works outside a pager", () => {
  const rail = (
    <HorizontalScroll>
      <div>Gusts</div>
    </HorizontalScroll>
  );
  expect(renderToStaticMarkup(rail)).toContain("Gusts");
  expect(blocksExternalGesture).not.toHaveBeenCalled();
  const pager = Gesture.Pan();
  renderToStaticMarkup(
    <SwipeContext.Provider value={pager}>{rail}</SwipeContext.Provider>
  );
  expect(blocksExternalGesture).toHaveBeenCalledWith(pager);
});
