// The control in the pull area and the gesture must always agree.
export function homePullAction(
  active: boolean,
  refreshing: boolean,
  pendingCount: number
) {
  if (!active) {
    return "inactive";
  }
  if (refreshing) {
    return "refreshing";
  }
  return pendingCount > 0 ? "reveal" : "refresh";
}

// Latest sorts by creation time. Backfilled rows can be unfamiliar without
// being newer than the post already at the top of the mixed timeline.
export function postsAbove<T extends { createdAt: string }>(
  items: T[],
  firstTimestamp: string | undefined
) {
  if (!firstTimestamp || !items.length) {
    return items;
  }
  const first = Date.parse(firstTimestamp);
  return items.filter((item) => Date.parse(item.createdAt) > first);
}
