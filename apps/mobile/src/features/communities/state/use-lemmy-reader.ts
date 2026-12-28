import { useEffect, useRef } from "react";

import { useScreenForeground } from "@/lib/lifecycle/use-screen-foreground";
import { useReconnect } from "@/lib/offline/use-reconnect";

import type { LemmyRequest } from "../lib/lemmy";
import { useScopedLemmy } from "./use-lemmy";
import type { useLemmyViewer } from "./use-lemmy";

export function useLemmyReader(
  viewer: ReturnType<typeof useLemmyViewer>,
  request: Extract<LemmyRequest, { kind: "discussion" | "feed" }>
) {
  const result = useScopedLemmy(viewer, request);
  const { refetch } = result;
  const focused = useScreenForeground();
  const wasFocused = useRef(focused);
  // The resource already loads on mount and whenever the request key changes.
  useEffect(() => {
    const resumed = focused && !wasFocused.current;
    wasFocused.current = focused;
    if (resumed) {
      void refetch();
    }
  }, [focused, refetch]);
  useReconnect(() => {
    if (focused) {
      void refetch();
    }
  });
  return { ...result, focused };
}
