export type SidebarSide = "left" | "right";

export const SIDEBAR_SWIPE_EDGE = 36;
export const SIDEBAR_SWIPE_LOCK = 12;
export const SIDEBAR_VERTICAL_LIMIT = 10;

export function sidebarSwipeDirection(side: SidebarSide, open: boolean) {
  "worklet";
  return (side === "left" ? 1 : -1) * (open ? -1 : 1);
}

export function sidebarSwipeProgress(
  open: boolean,
  distance: number,
  width: number
) {
  "worklet";
  const fraction = Math.max(0, Math.min(1, distance / width));
  return open ? 1 - fraction : fraction;
}

// Velocity is in points per second along the intended swipe. A quick reversal
// cancels a long pull, and a flick still needs more travel than a shaky tap.
export function shouldCommitSidebarSwipe(
  distance: number,
  velocity: number,
  width: number
) {
  "worklet";
  return (
    velocity > -550 &&
    (distance >= Math.min(76, width * 0.25) ||
      (distance >= 26 && velocity >= 550))
  );
}
