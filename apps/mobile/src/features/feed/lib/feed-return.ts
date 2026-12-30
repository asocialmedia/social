// Budget time for every screen so the recycler can fill rows during a long return.
export function feedReturnDuration(distance: number, viewport: number) {
  const screens = distance / Math.max(1, viewport);
  return Math.round(260 + 85 * screens);
}

// Ease into a steady glide, leaving more time to settle at the newest post.
export function feedReturnEasing(t: number) {
  "worklet";
  const start = 0.15;
  const end = 0.7;
  const speed = 2 / (1 + end - start);
  if (t < start) {
    return (speed * t * t) / (2 * start);
  }
  if (t > end) {
    return 1 - (speed * (1 - t) * (1 - t)) / (2 * (1 - end));
  }
  return speed * (t - start / 2);
}
