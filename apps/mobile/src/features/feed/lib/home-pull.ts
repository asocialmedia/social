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

// Leave room for a drag and its fling, without mounting a whole queue of
// media cards. Grow in pairs only after the contiguous window has measured.
export function previewCapacity(heights: readonly number[], viewport: number) {
  const available = heights.reduce((sum, value) => sum + value, 0);
  if (heights.length < 2 || viewport <= 0 || available >= viewport * 1.75) {
    return Math.max(2, heights.length);
  }
  return Math.min(6, heights.length + 2);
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

// Count only the neighbours covered by this pill. The nearest card is last
// in display order. Keep the committed queue intact until the pull settles.
export function remainingPillCount(
  total: number,
  neighbours: readonly { kind: string }[],
  exposed: number,
  source?: "native" | "external"
) {
  let remaining = total;
  for (
    let index = 0;
    index < Math.min(exposed, neighbours.length);
    index += 1
  ) {
    const native = neighbours[neighbours.length - index - 1]?.kind === "asm";
    if (!source || (source === "native") === native) {
      remaining -= 1;
    }
  }
  return Math.max(0, remaining);
}

// Android OverScroller's spline in dp, using ScrollView's normal friction.
// Distance and duration share the same initial slope even when the last
// measured post limits the available runway.
const inflection = 0.35;
const friction = 0.015 * 9.80665 * 39.37 * 160 * 0.84;
const durationExponent = 1 / (Math.log(0.78) / Math.log(0.9) - 1);
export const minimumPullVelocity = 100;

export function pullGlideDuration(distance: number, velocity: number) {
  "worklet";
  return (1000 * distance) / (inflection * velocity);
}

export function pullCoastDistance(velocity: number) {
  "worklet";
  const speed = velocity > minimumPullVelocity ? velocity * inflection : 0;
  return speed * (speed / friction) ** durationExponent;
}

// A native fling can finish the unexposed part of the first card after
// finger-up. Invert the distance curve so only the unused travel carries on.
export function remainingPullVelocity(velocity: number, offset: number) {
  "worklet";
  const distance = pullCoastDistance(velocity);
  if (offset <= 0 || distance <= offset) {
    return 0;
  }
  return velocity * (1 - offset / distance) ** (1 / (1 + durationExponent));
}

export function pullLanding(
  heights: readonly number[],
  travel: number,
  velocity: number
) {
  "worklet";
  // Require a deliberate first reveal even for a high-velocity tap. Once
  // moving, apply the same reveal threshold to the actual landing pixel.
  if (!revealDistance(heights, travel, true).count) {
    return 0;
  }
  const projected = travel + pullCoastDistance(velocity);
  const target = revealDistance(heights, projected, true);
  return Math.min(target.height, projected);
}

// The native ScrollView can consume a few dp during the same gesture.
// Keep the old row at exactly its last painted position across the prepend.
export function pullListOffset(height: number, travel: number, scroll: number) {
  return Math.max(0, height - travel + Math.max(0, scroll));
}

// Native offsets are rounded to physical pixels during placement.
export function withinPulledPost(offset: number, pinned: number) {
  "worklet";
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
