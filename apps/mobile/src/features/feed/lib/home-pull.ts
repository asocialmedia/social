export interface HomeNotice<T> {
  scope: string;
  native: T[];
  external: T[];
}

// Only the accepted batch lives here. Arrivals still in the source buffers
// must survive a scroll back to the top of the already loaded timeline.
export function remainingHomeNotice<T extends { id: string }>(
  notice: HomeNotice<T> | null,
  visible: ReadonlySet<string>,
  atFirstRow: boolean
): HomeNotice<T> | null {
  if (!notice || atFirstRow) {
    return null;
  }
  const native = notice.native.filter((post) => !visible.has(post.id));
  const external = notice.external.filter((post) => !visible.has(post.id));
  if (
    native.length === notice.native.length &&
    external.length === notice.external.length
  ) {
    return notice;
  }
  return native.length || external.length
    ? { ...notice, native, external }
    : null;
}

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
