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
