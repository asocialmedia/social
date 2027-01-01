import type { TimelineRow } from "./mixed-feed-rows";

// FlashList 2 divides twice the draw distance between the two directions.
// Keep a full viewport behind a fling for reversals and about three ahead.
// Offscreen tabs only need a small buffer until they become active.
export function feedDrawDistance(
  height: number,
  active: boolean,
  presented: boolean,
  atHead = false
) {
  // Avoid measuring offscreen cards while Android is still showing the splash.
  if (!presented) {
    return 0;
  }
  // The first post has no preceding recycler window. Spend that space
  // on the measured pull cards instead, then expand on the first scroll.
  if (active && atHead) {
    return Math.min(1600, Math.ceil(height * 1.25));
  }
  return active
    ? Math.min(2400, Math.max(1200, Math.ceil(height * 2.25)))
    : 500;
}

export function feedRowType(row: TimelineRow | { kind: "world" }) {
  if (row.kind === "world") {
    return "world";
  }
  if (row.kind === "asm") {
    return row.value.post.attachments?.length ? "asm-media" : "asm-text";
  }
  const { media, externalLink } = row.value;
  if (media.length > 1) {
    return "external-album";
  }
  if (media.length) {
    return media[0]?.type === "video" ? "external-video" : "external-image";
  }
  return externalLink ? "external-link" : "external-text";
}

// A recycled cell far down the feed cannot bridge a hole in the current run.
export function lastMountedRow(
  rows: readonly { id: string }[],
  mounted: ReadonlySet<string>,
  first: number
) {
  if (first < 0 || first >= rows.length || !mounted.has(rows[first].id)) {
    return -1;
  }
  let last = first;
  while (last + 1 < rows.length && mounted.has(rows[last + 1].id)) {
    last += 1;
  }
  return last;
}

// Only stop unassisted forward momentum. The reader keeps full control
// while dragging, reversing, returning, or reaching the actual footer.
export function outrunningFeed(
  offset: number,
  previous: number,
  viewport: number,
  end: number
) {
  "worklet";
  return (
    end > 0 &&
    viewport > 0 &&
    offset > previous &&
    offset + viewport * 1.15 >= end
  );
}
