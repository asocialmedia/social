import { discoveryFeedOptions } from "@asm/ui/lib/home-feed-controls";

import type {
  ExploreDiscoveryTab,
  ExploreTab,
} from "@/features/feed/state/tab-store";

export function explorePages(discovery: ExploreDiscoveryTab) {
  const { current } = discoveryFeedOptions(
    discovery === "for-you" ? "personalized" : discovery
  );
  return [
    { label: current.label, value: discovery },
    { label: "Gusts", value: "gusts" },
    { label: "People", value: "people" },
  ] as const;
}

// Web measures the grid after two 16px page gutters, with a 16px gap.
export function exploreColumns(width: number, tab: ExploreTab) {
  const contentWidth = width - 32;
  if (tab === "people") {
    if (contentWidth >= 900) {
      return 3;
    }
    return contentWidth >= 640 ? 2 : 1;
  }
  return Math.max(2, Math.min(4, Math.floor((contentWidth + 16) / 200)));
}

// A masonry viewport holds several cards per row. Render ahead of a fling
// while keeping adjacent pager tabs inexpensive.
export function exploreDrawDistance(height: number, active: boolean) {
  return active ? Math.min(1800, Math.ceil(height * 1.5)) : 320;
}
