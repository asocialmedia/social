import { createHash } from "node:crypto";

import type { ExternalAuthor } from "@asm/protocols/contracts";

import {
  blueskyMediaIsExplicit,
  isExplicitTagOrTopic,
} from "@/lib/protocols/content-labels";

export function escapeIlikePattern(value: string): string {
  return `%${value.replaceAll(/[\\%_]/g, "\\$&")}%`;
}

export function isExplicitBlueskyAuthor(author: ExternalAuthor): boolean {
  return (
    author.labels.some((label) => isExplicitTagOrTopic(label)) ||
    isExplicitTagOrTopic(author.handle) ||
    isExplicitTagOrTopic(author.displayName) ||
    Boolean(author.description && isExplicitTagOrTopic(author.description)) ||
    blueskyMediaIsExplicit({ author })
  );
}

export function matchesPeopleQuery(
  author: Pick<ExternalAuthor, "displayName" | "handle" | "description">,
  query: string
) {
  return (
    !query ||
    [author.displayName, author.handle, author.description].some((value) =>
      value?.toLowerCase().includes(query.toLowerCase())
    )
  );
}

interface BlueskyCandidate {
  author: ExternalAuthor;
  reason?: string | null;
}

export function mergeBlueskyCandidates(
  candidates: readonly BlueskyCandidate[]
) {
  const byDid = new Map<string, BlueskyCandidate>();
  for (const entry of candidates) {
    const { author } = entry;
    const first = byDid.get(author.id);
    if (!first) {
      byDid.set(author.id, entry);
      continue;
    }
    // Preserve recommendation order and reason, including when inventory supplies the date.
    byDid.set(author.id, {
      ...first,
      author: {
        ...first.author,
        avatarUrl: first.author.avatarUrl ?? author.avatarUrl,
        bannerUrl: first.author.bannerUrl ?? author.bannerUrl,
        createdAt: first.author.createdAt ?? author.createdAt,
        description: first.author.description ?? author.description,
        labels: [...new Set([...first.author.labels, ...author.labels])],
        upstreamCounts: {
          ...author.upstreamCounts,
          ...first.author.upstreamCounts,
        },
      },
    });
  }
  return [...byDid.values()];
}

// Track identities within one upstream page so changes in recommendation rank
// or availability cannot move an inventory account behind a numeric offset.
export function takeBlueskyCandidates(
  candidates: BlueskyCandidate[],
  limit: number,
  previous: string[] = []
) {
  const seen = new Set(previous);
  const remaining = candidates
    .map((candidate) => ({
      candidate,
      key: createHash("sha256")
        .update(candidate.author.id)
        .digest("base64url")
        .slice(0, 16),
    }))
    .filter(({ key }) => !seen.has(key));
  const selected = remaining.slice(0, limit);
  for (const { key } of selected) {
    seen.add(key);
  }
  return {
    items: selected.map(({ candidate }) => candidate),
    exhausted: remaining.length <= limit,
    seen: [...seen].slice(-64),
  };
}
