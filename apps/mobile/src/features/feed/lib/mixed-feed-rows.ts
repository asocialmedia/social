import type { ExternalPost } from "@asm/protocols/contracts";
import {
  feedHeadFreshMs,
  mixFeedItems,
  reconcileFeedOrder,
} from "@asm/protocols/discovery";
import type { FeedSource, MixedFeedItem } from "@asm/protocols/discovery";

import type { FeedRow } from "./feed-rows";

export type TimelineRow = MixedFeedItem<FeedRow>;

// Latest is already sorted by thread in mixedFeedRows. Anchoring the first
// source to finish would append newer posts from the other source at the end.
export function orderedTimelineRows(
  chronologicalHead: boolean,
  previous: TimelineRow[],
  incoming: TimelineRow[],
  orders: string[][],
  ranked: boolean
) {
  return chronologicalHead
    ? incoming
    : reconcileFeedOrder(
        previous,
        incoming,
        orders,
        ranked ? (row) => row.kind : undefined
      );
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
    if (row.kind === "bluesky") {
      result.push(row);
    } else {
      for (const value of row.value) {
        result.push({
          createdAt: value.post.createdAt,
          id: `asm:${value.post.id}`,
          kind: "asm",
          value,
        });
      }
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
  externalMore: boolean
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
  return {
    rows: end === rows.length - 1 ? rows : rows.slice(0, end + 1),
    pageNative: nativeEnd < 0 || nativeEnd === end,
    pageExternal: externalEnd < 0 || externalEnd === end,
  };
}

// A cached thread may have an old root and a brand new reply.
export function staleLatestHead(rows: TimelineRow[], now: number) {
  for (const row of rows) {
    if (Date.parse(row.createdAt) >= now - feedHeadFreshMs) {
      return false;
    }
    if (row.kind === "bluesky" || !row.value.hasThreadChild) {
      break;
    }
  }
  return rows.length > 0;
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
