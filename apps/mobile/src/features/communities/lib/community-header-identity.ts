// A single-post community may have less than Home's 100dp of scroll travel.
export const COMMUNITY_HIDE_AFTER = 20;

export function communityHeaderFrame(
  height: number,
  progress: number,
  compact: number
) {
  "worklet";
  const amount = Math.max(0, Math.min(1, progress));
  return {
    feedY: height * (compact - amount),
    layerY: -height * amount,
    spacerHeight: 48 + height * (1 - compact),
  };
}

// Keep the identity and sorting labels in separate slots during a partial scroll.
// A short feed can stop at any point in this transition.
export function communityToolbarState(progress: number) {
  "worklet";
  const compact = progress >= 0.85;
  return { identity: compact ? 1 : 0, sort: compact ? 0 : 1 };
}

// The fixed header layer follows native scroll until its section bar reaches
// the top. Further feed scrolling leaves the compact identity and navigation
// in place; reversing restores the expanded banner.
export function communityHeaderProgress(
  scrollY: number,
  collapseDistance: number
) {
  "worklet";
  const distance = Math.max(1, collapseDistance);
  const progress = scrollY / distance;
  if (progress <= 0) {
    return 0;
  }
  if (progress >= 1) {
    return 1;
  }
  return progress;
}

// The compact identity takes the last 48dp of the expanded header, over the sort bar.
export function lemmyHeaderMode(
  height: number,
  offset: number,
  hidingSorts: boolean
) {
  if (height <= 48 || offset < height - 48) {
    return "expanded";
  }
  return hidingSorts ? "identity" : "sorts";
}
