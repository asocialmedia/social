import type { ExternalPost } from "@asm/protocols/contracts";

// A quote renders the original above the author's commentary. An unresolved
// original cannot establish freshness until its age is known.
export function externalLeadTime(post: ExternalPost) {
  if (post.quote) {
    return Date.parse(post.quote.createdAt);
  }
  return post.quotedUri ? Number.NaN : Date.parse(post.createdAt);
}

// Keep at most three inactive previews. The pill targets the first row,
// while a drag approaches the same queue from the opposite end.
export function homePreviewWindow<T>(queue: readonly T[]) {
  return queue.length > 3
    ? { destination: queue[0], neighbours: queue.slice(-2) }
    : { destination: undefined, neighbours: [...queue] };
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

export function openingDelay(createdAt: string | undefined, now: number) {
  const age = createdAt ? now - Date.parse(createdAt) : Number.NaN;
  return age >= 0 && age < 90_000 ? 350 : 2500;
}

// Heights are ordered from the neighbour touching the visible card outward.
// A reversal can shrink the selection again until the finger is released.
export function revealDistance(heights: readonly number[], travel: number) {
  "worklet";
  let count = 0;
  let height = 0;
  for (const next of heights) {
    if (!(next > 0) || travel - height < Math.min(64, next * 0.35)) {
      break;
    }
    count += 1;
    height += next;
  }
  return { count, height };
}
