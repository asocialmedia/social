import { readDiscoveryWindow } from "@asm/protocols/discovery";
import type { DiscoveryPage } from "@asm/protocols/discovery";

export interface DiscoveryPosition {
  cursor: string | null;
  level: number;
  topicPage: number;
  pages: number;
}

export type ProgressiveDiscoveryPage = DiscoveryPage & {
  nextPosition: DiscoveryPosition | null;
};

export const initialDiscoveryPosition: DiscoveryPosition = {
  cursor: null,
  level: 0,
  pages: 0,
  topicPage: 0,
};

export function nextDiscoveryPosition(
  position: DiscoveryPosition,
  page: DiscoveryPage
): DiscoveryPosition | null {
  if (page.cursor && page.cursor !== position.cursor) {
    return { ...position, cursor: page.cursor, pages: position.pages + 1 };
  }
  if (position.level === 0) {
    return { cursor: null, level: 1, pages: 0, topicPage: 0 };
  }
  if (position.level === 1) {
    return page.moreRelatedTopics
      ? { cursor: null, level: 1, pages: 0, topicPage: position.topicPage + 1 }
      : { cursor: null, level: 2, pages: 0, topicPage: 0 };
  }
  return null;
}

// Each load can move through the focused, neighboring and broad pools without recycling a head.
export async function readProgressiveDiscovery(
  options: Parameters<typeof readDiscoveryWindow>[0],
  position: DiscoveryPosition,
  known: ReadonlySet<string>,
  read = readDiscoveryWindow,
  maximumLevel = 2
): Promise<ProgressiveDiscoveryPage> {
  let current = position;
  const signal = AbortSignal.any([options.signal, AbortSignal.timeout(30_000)]);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    // oxlint-disable-next-line no-await-in-loop -- each bounded read depends on the previous pool's continuation.
    const page = await read(
      {
        ...options,
        cursor: current.cursor,
        discoveryLevel: current.level,
        signal,
        topicPage: current.topicPage,
      },
      known
    );
    if (page.sourceStatus) {
      return { ...page, nextPosition: null };
    }
    if (page.partial && !page.items.length && !page.cursor) {
      throw new Error(
        "Recommendations are temporarily unavailable. Please retry."
      );
    }
    const continuation = nextDiscoveryPosition(current, page);
    const nextPosition =
      continuation && continuation.level <= maximumLevel ? continuation : null;
    if (
      maximumLevel === 1 &&
      current.level === 0 &&
      nextPosition?.level === 1 &&
      page.items.length > 0 &&
      page.items.length < 5 &&
      attempt < 2
    ) {
      const seen = new Set(known);
      for (const item of page.items) {
        seen.add(item.id);
      }
      // An optional top-up must not discard a working exact page or skip its next cursor.
      // oxlint-disable-next-line no-await-in-loop -- only after exhausting exact matches.
      const extra = await read(
        {
          ...options,
          cursor: null,
          discoveryLevel: 1,
          topicPage: 0,
          signal: AbortSignal.any([signal, AbortSignal.timeout(1200)]),
        },
        seen
      ).catch(() => null);
      signal.throwIfAborted();
      if (
        !extra ||
        extra.sourceStatus ||
        (extra.partial && !extra.items.length)
      ) {
        return { ...page, nextPosition };
      }
      const next = nextDiscoveryPosition(nextPosition, extra);
      return {
        ...extra,
        items: [
          ...page.items,
          ...extra.items.filter((item) => !seen.has(item.id)),
        ],
        partial: page.partial || extra.partial,
        nextPosition: next?.level === 1 ? next : null,
      };
    }
    if (
      page.items.length ||
      (options.content === "video" && Boolean(page.cursor)) ||
      !nextPosition ||
      attempt === 2
    ) {
      return { ...page, nextPosition };
    }
    current = nextPosition;
  }
  throw new Error("Discovery did not advance");
}
