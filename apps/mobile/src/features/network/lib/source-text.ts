import { expandMastodonLinks } from "@asm/protocols/contracts";
import type { TextSegment } from "@asm/protocols/contracts";

import type { BioSegment } from "@/features/home/components/profile-utils";

export function externalInlineSegments(
  source: TextSegment[],
  provider?: "bluesky" | "mastodon"
): BioSegment[] {
  const result: BioSegment[] = [];
  const mastodon = provider === "mastodon";
  for (const segment of mastodon ? expandMastodonLinks(source) : source) {
    if (segment.href) {
      if (mastodon) {
        result.push({
          type: "url",
          url: segment.href,
          label: new URL(segment.href).hostname,
        });
      } else if (segment.text.startsWith("@")) {
        const match = /(?:bsky\.app\/profile\/|^at:\/\/)(?<actor>[^/?#]+)/.exec(
          segment.href
        );
        const username = segment.text.replace(/^@/, "");
        result.push({
          actor: match?.groups?.actor ? decodeURIComponent(match[1]) : username,
          type: "mention",
          username,
        });
      } else if (segment.text.startsWith("#")) {
        result.push({ tag: segment.text.replace(/^#/, ""), type: "tag" });
      } else {
        result.push({ label: segment.text, type: "url", url: segment.href });
      }
      continue;
    }
    const pattern = /@[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+)+|#[\p{L}\p{N}_-]+/gu;
    let cursor = 0;
    for (const match of segment.text.matchAll(pattern)) {
      if (match.index > cursor) {
        result.push({
          text: segment.text.slice(cursor, match.index),
          type: "text",
        });
      }
      const [token] = match;
      if (mastodon && token.startsWith("@")) {
        result.push({ text: token, type: "text" });
      } else if (token.startsWith("@")) {
        result.push({
          actor: token.slice(1),
          type: "mention",
          username: token.slice(1),
        });
      } else {
        result.push({ tag: token.slice(1), type: "tag" });
      }
      cursor = match.index + token.length;
    }
    if (cursor < segment.text.length) {
      result.push({ text: segment.text.slice(cursor), type: "text" });
    }
  }
  return result;
}
