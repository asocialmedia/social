import { useIsFocused } from "expo-router";
import { useEffect, useRef } from "react";
import { AppState } from "react-native";

// The active screen owns the timer. Resuming foreground playback or returning
// from another route must not wait for the next scheduled check.
export function useExternalRevalidation(
  enabled: boolean,
  read: (signal: AbortSignal) => Promise<void>
) {
  const focused = useIsFocused();
  const previousFocus = useRef(focused);
  useEffect(() => {
    const resumed = focused && !previousFocus.current;
    previousFocus.current = focused;
    if (!focused || !enabled) {
      return;
    }
    const controller = new AbortController();
    let pending = false;
    async function check() {
      if (
        pending ||
        controller.signal.aborted ||
        AppState.currentState !== "active"
      ) {
        return;
      }
      pending = true;
      await read(controller.signal);
      pending = false;
    }
    if (resumed) {
      void check();
    }
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        void check();
      }
    });
    const timer = setInterval(() => {
      void check();
    }, 45_000);
    return () => {
      clearInterval(timer);
      subscription.remove();
      controller.abort();
    };
  }, [enabled, focused, read]);
}
