import type { ExternalPost } from "@asm/protocols/contracts";
import { mixFeedItems, reconcileFeedOrder } from "@asm/protocols/discovery";
import type { FeedSource, MixedFeedItem } from "@asm/protocols/discovery";

import type { FeedRow } from "./feed-rows";
import { externalLeadTime } from "./home-pull";

export type TimelineRow = MixedFeedItem<FeedRow>;

// Latest is already sorted by thread in mixedFeedRows. Anchoring the first
// source to finish would append newer posts from the other source at the end.
export function orderedTimelineRows(
  chronologicalHead: boolean,
  previous: TimelineRow[],
  incoming: TimelineRow[],
  orders: string[][],
  ranked: boolean,
  provisional = false
) {
  return chronologicalHead || provisional
    ? incoming
    : reconcileFeedOrder(
        previous,
        incoming,
        orders,
        ranked ? (row) => row.kind : undefined
      );
}

export function visibleLeadTime(row: TimelineRow | undefined) {
  if (!row) {
    return Number.NaN;
  }
  if (row.kind !== "asm") {
    return externalLeadTime(row.value);
  }
  const { post, hasThreadParent } = row.value;
  if (!hasThreadParent) {
    if (post.external?.quote) {
      return externalLeadTime(post.external);
    }
    if (post.parentPostId || post.externalParent) {
      return Date.parse(post.parentPost?.createdAt ?? "");
    }
  }
  return Date.parse(row.createdAt);
}

// Choose one recent root from the opening viewport and its buffer.
// Keep replies attached and preserve the ranking of every other group.
export function freshestOpening(rows: TimelineRow[], now = Date.now()) {
  let index = 0;
  let newest = -Infinity;
  for (let i = 0; i < Math.min(20, rows.length); i += 1) {
    const row = rows[i];
    if (!row || (row.kind === "asm" && row.value.hasThreadParent)) {
      continue;
    }
    const time = visibleLeadTime(row);
    if (time > newest && time <= now) {
      newest = time;
      index = i;
    }
  }
  if (!index) {
    return rows;
  }
  let end = index + 1;
  while (end < rows.length) {
    const row = rows[end];
    if (row?.kind !== "asm" || !row.value.hasThreadParent) {
      break;
    }
    end += 1;
  }
  return [
    ...rows.slice(index, end),
    ...rows.slice(0, index),
    ...rows.slice(end),
  ];
}

// Restore only the visible neighbourhood, using rows that still passed the
// current filters. A thread moves as a unit even if the saved row was a reply.
export function resumeReadingWindow(
  rows: TimelineRow[],
  id: string,
  following: string[],
  order?: string[]
) {
  const index = rows.findIndex((row) => row.id === id);
  if (index === -1 || (!following.length && !order?.length)) {
    return rows;
  }
  const groups: TimelineRow[][] = [];
  const byId = new Map<string, TimelineRow[]>();
  for (const row of rows) {
    let group = groups.at(-1);
    if (!group || row.kind !== "asm" || !row.value.hasThreadParent) {
      group = [];
      groups.push(group);
    }
    group.push(row);
    byId.set(row.id, group);
  }
  const anchor = byId.get(id);
  if (!anchor) {
    return rows;
  }
  if (order?.includes(id)) {
    // Replay only groups still present after current policy and thread filters.
    const ordered = new Set<TimelineRow[]>();
    for (const key of order) {
      const group = byId.get(key);
      if (group) {
        ordered.add(group);
      }
    }
    const first = groups.findIndex((group) => ordered.has(group));
    return [
      ...groups.slice(0, first),
      ...ordered,
      ...groups.slice(first).filter((group) => !ordered.has(group)),
    ].flat();
  }
  const after = new Set<TimelineRow[]>();
  for (const key of following) {
    const group = byId.get(key);
    if (group && group !== anchor) {
      after.add(group);
    }
  }
  return groups.flatMap((group) => {
    if (group === anchor) {
      return [...group, ...[...after].flat()];
    }
    return after.has(group) ? [] : group;
  });
}

export function nativePostForRow(row: TimelineRow | undefined) {
  return row?.kind === "asm" ? row.value.post : undefined;
}

export function mixedFeedRows(
  native: FeedRow[],
  external: ExternalPost[],
  source: FeedSource,
  latest: boolean
): TimelineRow[] {
  const groups: FeedRow[][] = [];
  let current: FeedRow[] = [];
  for (const row of native) {
    current.push(row);
    if (!row.hasThreadChild) {
      groups.push(current);
      current = [];
    }
  }
  if (current.length > 0) {
    groups.push(current);
  }
  const mixed = mixFeedItems(groups, external, {
    createdAt: (group) => {
      let newest = "";
      for (const row of group) {
        if (row.post.createdAt > newest) {
          newest = row.post.createdAt;
        }
      }
      return newest;
    },
    id: (group) => group[0]?.post.id ?? "",
    latest,
    source,
  });
  const result: TimelineRow[] = [];
  for (const row of mixed) {
    if (row.kind === "asm") {
      for (const value of row.value) {
        result.push({
          createdAt: value.post.createdAt,
          id: `asm:${value.post.id}`,
          kind: "asm",
          value,
        });
      }
    } else {
      result.push(row);
    }
  }
  return result;
}

// Identity comparison for the stabilization in the list: same order, same
// row objects, so the memoized row skips the pass entirely.
export function areTimelineRowsIdentical(
  a: readonly TimelineRow[],
  b: readonly TimelineRow[]
): boolean {
  return a.length === b.length && a.every((row, index) => row === b[index]);
}

// Row-identity stabilizer for FlashList memoization. Recomputes (view-count
// reconciles, exposure writes, Bluesky polls) rebuild every row wrapper even
// when the underlying post is untouched, which defeats the memoized row and
// re-renders every mounted card mid-scroll. Reuse the previous row object
// whenever the same id carries the same post reference and thread flags, so
// only genuinely changed rows re-render. Order follows `next`.
export function stableTimelineRows(
  previous: readonly TimelineRow[],
  next: readonly TimelineRow[]
): TimelineRow[] {
  if (previous.length === 0) {
    return [...next];
  }
  const byId = new Map<string, TimelineRow>();
  for (const row of previous) {
    if (!byId.has(row.id)) {
      byId.set(row.id, row);
    }
  }
  let reused = 0;
  const result = next.map((row) => {
    const prior = byId.get(row.id);
    if (!prior || prior.kind !== row.kind) {
      return row;
    }
    if (row.kind === "asm" && prior.kind === "asm") {
      if (
        prior.value.post === row.value.post &&
        prior.value.hasThreadChild === row.value.hasThreadChild &&
        prior.value.hasThreadParent === row.value.hasThreadParent &&
        prior.createdAt === row.createdAt
      ) {
        reused += 1;
        return prior;
      }
      return row;
    }
    if (prior.value === row.value && prior.createdAt === row.createdAt) {
      reused += 1;
      return prior;
    }
    return row;
  });
  // Every row is new (first load, source switch): skip the copy.
  if (reused === 0 && previous.length !== next.length) {
    return [...next];
  }
  return result;
}

// A cursor can still produce rows newer than the other source's oldest row.
// Commit only the shared chronological range. Retain the rest in the source
// caches until the next page extends that range or a source stops paging.
export function latestWindow(
  rows: TimelineRow[],
  nativeMore: boolean,
  externalMore: boolean,
  restored?: readonly string[]
) {
  if (!nativeMore && !externalMore) {
    return { rows, pageNative: true, pageExternal: true };
  }
  let nativeEnd = -1;
  let externalEnd = -1;
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    if (rows[i]?.kind === "asm") {
      if (nativeMore && nativeEnd < 0) {
        nativeEnd = i;
      }
    } else if (externalMore && externalEnd < 0) {
      externalEnd = i;
    }
    if (
      (!nativeMore || nativeEnd >= 0) &&
      (!externalMore || externalEnd >= 0)
    ) {
      break;
    }
  }
  let end = rows.length - 1;
  if (nativeEnd >= 0) {
    end = Math.min(end, nativeEnd);
  }
  if (externalEnd >= 0) {
    end = Math.min(end, externalEnd);
  }
  // The second live cursor can narrow the shared range after first paint.
  // Retain rows the reader already saw, but still page the limiting source.
  let visibleEnd = end;
  if (restored?.length && end < rows.length - 1) {
    const visible = new Set(restored);
    for (let i = rows.length - 1; i > end; i -= 1) {
      if (visible.has(rows[i].id)) {
        visibleEnd = i;
        break;
      }
    }
  }
  return {
    rows: visibleEnd === rows.length - 1 ? rows : rows.slice(0, visibleEnd + 1),
    pageNative: nativeEnd < 0 || nativeEnd === end,
    pageExternal: externalEnd < 0 || externalEnd === end,
  };
}

// Cache misses return a new empty pages array on every read. Never schedule
// another render for equivalent rows just because the input was rebuilt.
export function needsTimelineCommit(
  previous: TimelineRow[],
  next: TimelineRow[],
  contextChanged: boolean
) {
  return contextChanged || !areTimelineRowsIdentical(previous, next);
}
