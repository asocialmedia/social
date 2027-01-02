import { useIsFocused } from "expo-router";
import { useCallback, useLayoutEffect, useRef } from "react";

import { authClient } from "@/features/auth/lib/auth-client";
import { getApiBaseUrl } from "@/lib/network/api-env";

import { viewBatcher } from "../lib/view-batcher";

export const POST_VIEWABILITY = {
  minimumViewTime: 300,
  viewAreaCoveragePercentThreshold: 50,
};

function report(ids: string[], viewerId?: string | null) {
  if (viewerId && ids.length) {
    viewBatcher.markVisible(ids, viewerId, {
      apiBase: getApiBaseUrl(),
      getCookie: () => authClient.getCookie(),
    });
  }
}

// Lists can retain the first callback even after authentication or focus
// changes. A pre-mounted tab must wait until it actually becomes visible.
export function useVisiblePosts(
  viewerId: string | null | undefined,
  active = true
) {
  const focused = useIsFocused();
  const latest = useRef<string[]>([]);
  const reader = useRef<string | null>(null);
  useLayoutEffect(() => {
    reader.current = focused && active ? (viewerId ?? null) : null;
    report(latest.current, reader.current);
    return () => {
      reader.current = null;
    };
  }, [focused, active, viewerId]);
  return useCallback((ids: string[]) => {
    latest.current = ids;
    report(ids, reader.current);
  }, []);
}
