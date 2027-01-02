import { createContext, useContext, useEffect, useRef } from "react";
import type { RefObject } from "react";
import { Keyboard } from "react-native";
import type { ScrollResponderType, ViewInstance } from "react-native";

interface EddieList {
  getScrollResponder: () => ScrollResponderType | null | undefined;
}
export const EddieScroll = createContext<RefObject<EddieList | null> | null>(
  null
);

// The field can be visible while the submit row just below it is covered.
// Measure the whole composer and ask its own list to reveal only the overlap.
export function useEddieKeyboard(focused: boolean) {
  const list = useContext(EddieScroll);
  const box = useRef<ViewInstance>(null);
  useEffect(() => {
    if (!focused || !list) {
      return;
    }
    let active = true;
    const reveal = () => {
      const node = box.current;
      if (!node) {
        return;
      }
      node.measureInWindow((_x, y, _width, height) => {
        const top = Keyboard.metrics()?.screenY;
        if (
          !active ||
          box.current !== node ||
          top === undefined ||
          y + height + 12 <= top
        ) {
          return;
        }
        list.current
          ?.getScrollResponder()
          ?.scrollResponderScrollNativeHandleToKeyboard(node, 12, true);
      });
    };
    const listener = Keyboard.addListener("keyboardDidShow", reveal);
    if (Keyboard.isVisible()) {
      reveal();
    }
    return () => {
      active = false;
      listener.remove();
    };
  }, [focused, list]);
  return box;
}
