import { countGraphemes, splitGraphemes } from "unicode-segmenter/grapheme";

const maxParts = 10;
const maxCharacters = 300;
const maxBytes = 3000;
const whitespace = /^\s+$/u;

export interface BlueskyPart {
  text: string;
  characters: number;
}

export type BlueskyDelivery = "published" | "incomplete";

// Use the same Unicode boundaries on Hermes, web and the server. Keep the full
// grapheme intact even if a long sequence reaches the byte limit first.
export function blueskyThread(content: string): BlueskyPart[] {
  const text = content.trim();
  if (!text || text.length > maxParts * maxBytes) {
    return [];
  }
  const encoder = new TextEncoder();
  const parts: BlueskyPart[] = [];
  let remaining = text;
  while (remaining && parts.length < maxParts) {
    let bytes = 0;
    let length = 0;
    let wordBoundary = 0;
    let characters = 0;
    for (const grapheme of splitGraphemes(remaining)) {
      bytes += encoder.encode(grapheme).length;
      if (bytes > maxBytes || characters === maxCharacters) {
        break;
      }
      if (whitespace.test(grapheme)) {
        wordBoundary = length;
      }
      characters += 1;
      length += grapheme.length;
    }
    if (!length) {
      return [];
    }
    const end =
      length < remaining.length && wordBoundary > length / 2
        ? wordBoundary
        : length;
    const part = remaining.slice(0, end).trimEnd();
    parts.push({ characters: countGraphemes(part), text: part });
    remaining = remaining.slice(end).trimStart();
  }
  return remaining ? [] : parts;
}

export function blueskyThreadSummary(parts: BlueskyPart[]) {
  if (!parts.length) {
    return "Text must fit in 10 Bluesky posts.";
  }
  const last = parts.at(-1);
  const prefix = parts.length > 1 ? `${parts.length} posts · Last post ` : "";
  return `${prefix}${last?.characters}/300 characters`;
}

export function blueskyDeliveryMessage(status?: BlueskyDelivery) {
  return status === "published"
    ? "Posted to ASM and Bluesky."
    : "Posted to ASM. Check Bluesky before retrying. Some or all of the thread may be missing.";
}
