import type { FeedMotion } from "@/features/feed/lib/header-visibility";

import type { ExploreResource } from "./explore-cache";

export type ExploreStatus = "error" | "loading" | "success";

export interface ExploreScrollReset {
  atTop: boolean;
  hidden: false;
  motion: FeedMotion;
  offset: number;
  revealed: false;
}

export function exploreScrollReset(offset: number): ExploreScrollReset {
  const clamped = Number.isFinite(offset) ? Math.max(0, offset) : 0;
  return {
    atTop: clamped === 0,
    hidden: false,
    motion: "idle",
    offset: clamped,
    revealed: false,
  };
}

export function exploreDisplayStatus(
  hasContent: boolean,
  asm: Pick<ExploreResource, "data" | "error">,
  bluesky?: ExploreStatus
): ExploreStatus {
  if (hasContent) {
    return "success";
  }
  if ((!asm.data && !asm.error) || bluesky === "loading") {
    return "loading";
  }
  return asm.error || bluesky === "error" ? "error" : "success";
}

// Web's People discovery has no explore-cache page: its status is the
// suggestions status. Content wins, then a bare load, then an error with
// nothing to show, else the empty state.
export function peopleDiscoveryStatus(
  hasAccounts: boolean,
  loading: boolean,
  error: string | null
): ExploreStatus {
  if (hasAccounts) {
    return "success";
  }
  if (loading) {
    return "loading";
  }
  return error ? "error" : "success";
}

// Accept background updates only at rest at the top. Pulling below zero
// belongs to refresh and scrolling through the grid must never move a card.
export function canApplyExploreUpdates(
  active: boolean,
  refreshing: boolean,
  offset: number
) {
  return active && !refreshing && offset === 0;
}
