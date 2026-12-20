import type { ExternalPost } from "@asm/protocols/contracts";

// A caption on a different image or reply is a distinct contribution.
export function externalCopyContext(post: ExternalPost) {
  return JSON.stringify([
    post.quote?.id,
    post.replyTo,
    post.replyRoot,
    post.externalLink?.url,
    post.media.map((media) => media.url),
    post.unavailableQuote ? post.id : null,
  ]);
}

export function uniqueFeedContent<T>(
  items: T[],
  content: (item: T) => string,
  context: (item: T) => string = () => ""
): T[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    const raw = content(item).normalize("NFKC").replaceAll(/\s+/gu, " ").trim();
    if (raw.length < 64) {
      return true;
    }
    // Preserve case-sensitive link paths and the order of words, numbers and negations.
    const text = raw
      .split(/(?<url>https?:\/\/\S+)/giu)
      .map((part, index) => (index % 2 ? part : part.toLowerCase()))
      .join("");
    const key = JSON.stringify([context(item), text]);
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
}

// Repeated prompts with distinct answers remain reachable. Only move an
// intervening ranked item forward when another choice actually exists.
export function spaceRepeatedPrompts<T>(
  items: T[],
  content: (item: T) => string
): T[] {
  const keys = items.map((item) => {
    const raw = content(item).slice(0, 512);
    const newline = raw.indexOf("\n");
    if (newline < 10 || newline > 96 || !raw.slice(newline + 1).trim()) {
      return "";
    }
    const words = raw
      .slice(0, newline)
      .normalize("NFKC")
      .toLowerCase()
      .match(/[\p{L}\p{N}]+/gu);
    return words && words.length >= 3 ? words.join(" ") : "";
  });
  const counts = new Map<string, number>();
  for (const key of keys) {
    if (key) {
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  const pending = items.map((item, index) => ({
    item,
    key: keys[index] ?? "",
  }));
  const result: T[] = [];
  const last = new Map<string, number>();
  while (pending.length) {
    const index = pending
      .slice(0, 8)
      .findIndex(
        ({ key }) =>
          !key ||
          (counts.get(key) ?? 0) < 3 ||
          result.length - (last.get(key) ?? -4) >= 4
      );
    const [next] = pending.splice(Math.max(0, index), 1);
    if (next) {
      last.set(next.key, result.length);
      result.push(next.item);
    }
  }
  return result;
}
