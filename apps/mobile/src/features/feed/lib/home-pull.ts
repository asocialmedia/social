import type { ExternalPost } from "@asm/protocols/contracts";

// A quote renders the original above the author's commentary. An unresolved
// original cannot establish freshness until its age is known.
export function externalLeadDate(post: ExternalPost) {
  if (post.quote) {
    return post.quote.createdAt;
  }
  return post.quotedUri ? undefined : post.createdAt;
}

export function externalLeadTime(post: ExternalPost) {
  return Date.parse(externalLeadDate(post) ?? "");
}

// Keep the destination fresh without continuously reordering the neighbours
// touching the reader. A later probe can contain older backfill.
export function heldWithFreshLead(queue: ExternalPost[], now: number) {
  let newest = -Infinity;
  let lead = 0;
  for (const [index, item] of queue.entries()) {
    const time = externalLeadTime(item);
    if (time > newest && time <= now) {
      lead = index;
      newest = time;
    }
  }
  const item = queue[lead];
  return lead && item
    ? [item, ...queue.slice(0, lead), ...queue.slice(lead + 1)]
    : queue;
}

// Keep the nearest rows stable as the queue grows. Reserve the farthest
// card for the pill only when it lies outside the measured drag window.
export function homePreviewWindow<T>(queue: readonly T[], capacity = 2) {
  return queue.length > capacity + 1
    ? { destination: queue[0], neighbours: queue.slice(-capacity) }
    : { destination: undefined, neighbours: [...queue] };
}

// Only grow when every neighbour has measured and short posts would stop
// an ordinary long drag. Mount at most five rows including the destination.
export function previewCapacity(heights: readonly number[], viewport: number) {
  if (!heights.length || viewport <= 0) {
    return 2;
  }
  const available = heights.reduce((sum, value) => sum + value, 0);
  return available < viewport * 0.7 ? 4 : 2;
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
export function revealDistance(
  heights: readonly number[],
  travel: number,
  partial = false
) {
  "worklet";
  let count = 0;
  let height = 0;
  for (const next of heights) {
    if (
      !(next > 0) ||
      travel - height < Math.min(partial ? 12 : 64, next * 0.35)
    ) {
      break;
    }
    count += 1;
    height += next;
  }
  return { count, height };
}

// A slow release stops within the current post. Forward momentum is
// bounded by the last threshold the finger crossed, never another card.
export function pullLanding(
  heights: readonly number[],
  travel: number,
  velocity: number
) {
  "worklet";
  const target = revealDistance(heights, travel, true);
  if (!target.count) {
    return 0;
  }
  // A resting finger keeps its pixel. Only a deliberate fling earns coast,
  // and it cannot mark the next untouched row seen.
  // Decelerate at 5000 dp/s² up to 200 ms so a slow drag settles quickly.
  const coast =
    velocity > 100
      ? Math.min(260, velocity * 0.1, (velocity * velocity) / 10_000)
      : 0;
  return Math.min(target.height, travel + coast);
}

// The native ScrollView can consume a few dp during the same gesture.
// Keep the old row at exactly its last painted position across the prepend.
export function pullListOffset(height: number, travel: number, scroll: number) {
  return Math.max(0, height - travel + Math.max(0, scroll));
}

// Native offsets are rounded to physical pixels during placement.
export function withinPulledPost(offset: number, pinned: number) {
  return pinned > 0 && offset > 0 && offset <= pinned + 1;
}

// A short return has its first window mounted. A tall, partially read
// arrival also owns that window even when its hidden part exceeds a screen.
export function canPlaceFeedHead(
  offset: number,
  pinned: number,
  windowHeight: number
) {
  return (
    offset > 0 && (offset <= windowHeight || withinPulledPost(offset, pinned))
  );
}
