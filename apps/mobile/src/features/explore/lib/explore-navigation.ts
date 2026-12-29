import type { ExploreTab } from "@/features/feed/state/tab-store";

export const EXPLORE_PAGES = [
  { label: "For you", value: "for-you" },
  { label: "Gusts", value: "gusts" },
  { label: "People", value: "people" },
  { label: "Trending", value: "trending" },
] as const;

export function explorePageIndex(tab: ExploreTab): number {
  return EXPLORE_PAGES.findIndex((page) => page.value === tab);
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
