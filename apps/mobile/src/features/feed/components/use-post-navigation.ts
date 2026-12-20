import { useFocusEffect } from "expo-router";
import { useCallback, useRef } from "react";

// Lock synchronously before the router can enqueue another push. Returning
// to this screen restores interaction immediately, including hardware Back.
export function usePostNavigation() {
  const lockedUntil = useRef(0);
  useFocusEffect(
    useCallback(() => {
      lockedUntil.current = 0;
      return () => {
        lockedUntil.current = Infinity;
      };
    }, [])
  );
  return useCallback((navigate: () => void) => {
    const now = Date.now();
    if (now < lockedUntil.current) {
      return;
    }
    lockedUntil.current = now + 1200;
    navigate();
  }, []);
}
