import {
  normalizeMessageSearchQuery,
  normalizeMessageSearchText,
} from "@asm/messages/normalization";

import type { LocalHistory, LocalLine } from "./history";

export interface HistoryPage {
  lines: LocalLine[];
  before: number | null;
}

// The first read pins the upper bound. Keep a single page in memory and
// return a continuation only after finding a real additional match.
export async function searchHistory(
  history: Pick<LocalHistory, "latest">,
  room: string,
  query: string,
  signal: AbortSignal,
  before?: number
): Promise<HistoryPage> {
  const { valid, tokens } = normalizeMessageSearchQuery(query);
  if (!valid || !tokens.length) {
    throw new Error("Invalid private search query");
  }
  const lines: LocalLine[] = [];
  let cursor = before;
  while (true) {
    signal.throwIfAborted();
    // oxlint-disable-next-line no-await-in-loop -- Each older page uses the oldest sequence of the previous one.
    const page = await history.latest(room, cursor);
    signal.throwIfAborted();
    for (const item of page.toReversed()) {
      const text = normalizeMessageSearchText(
        [item.text, item.attachment?.name].join(" ")
      );
      if (tokens.every((token) => text.includes(token))) {
        if (lines.length === 50) {
          return { lines, before: lines.at(-1)?.sequence ?? null };
        }
        lines.push(item);
      }
    }
    if (page.length < 50) {
      return { lines, before: null };
    }
    cursor = page[0].sequence;
  }
}
