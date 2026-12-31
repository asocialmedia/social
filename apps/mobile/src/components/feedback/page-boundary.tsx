import { useIsFocused } from "expo-router";
import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
} from "react";
import { useWindowDimensions, View } from "react-native";
import type { ViewInstance } from "react-native";

// A detail scroll view contains several independently paged lists. Check each
// section's own end when scrolling or when content above it changes size.
export function usePageBoundaries() {
  return useMemo(() => {
    const listeners = new Set<() => void>();
    return {
      subscribe(listener: () => void) {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
      check() {
        for (const listener of listeners) {
          listener();
        }
      },
    };
  }, []);
}

export const PageBoundaries = createContext<ReturnType<
  typeof usePageBoundaries
> | null>(null);

// Mount only while there is a next page and no pending read or error. The
// initial measurement covers short pages where onEndReached never fires.
export function PageBoundary({ onReach }: { onReach: () => void }) {
  const { height } = useWindowDimensions();
  const focused = useIsFocused();
  const boundaries = useContext(PageBoundaries);
  const marker = useRef<ViewInstance>(null);
  const latest = useRef(onReach);
  useLayoutEffect(() => {
    latest.current = onReach;
  }, [onReach]);
  useEffect(() => {
    if (!focused) {
      return;
    }
    let active = true;
    let requested = false;
    let frame: number | undefined;
    const check = () => {
      if (requested || frame !== undefined) {
        return;
      }
      frame = requestAnimationFrame(() => {
        frame = undefined;
        marker.current?.measureInWindow((_x, y, width, markerHeight) => {
          if (
            active &&
            !requested &&
            width > 0 &&
            markerHeight > 0 &&
            y <= height * 1.5
          ) {
            requested = true;
            latest.current();
          }
        });
      });
    };
    const unsubscribe = boundaries?.subscribe(check);
    check();
    return () => {
      active = false;
      unsubscribe?.();
      if (frame !== undefined) {
        cancelAnimationFrame(frame);
      }
    };
  }, [boundaries, focused, height]);
  return (
    <View
      ref={marker}
      collapsable={false}
      pointerEvents="none"
      style={{ height: 1, width: "100%" }}
    />
  );
}
