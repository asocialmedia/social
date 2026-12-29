import { externalFollowAuthors } from "@asm/db";

import { graphWindow } from "@/lib/recommendations/graph-window";
import type { GraphPolicy } from "@/lib/recommendations/graph-window";

import { readBlueskyProfileResource } from "./service";

// Rotate through a bounded set without consuming cursors or a lease from
// Following. One public head per selected account is enough for discovery.
export function sampledFollows(authors: string[], now: number) {
  const capacity = Math.min(authors.length, 5);
  if (!capacity) {
    return [];
  }
  const offset = (Math.floor(now / 60_000) * capacity) % authors.length;
  return [...authors.slice(offset), ...authors.slice(0, offset)].slice(
    0,
    capacity
  );
}

export async function followedExternalRecommendations(
  userId: string,
  includeCandidates: boolean,
  signal: AbortSignal,
  requestId: string,
  policy: GraphPolicy
) {
  const members = await externalFollowAuthors(userId);
  const authors = members.filter((author) => author.status === "active");
  const followed = new Set(authors.map((author) => author.did));
  if (!includeCandidates || !followed.size) {
    return { followed, items: [], partial: false };
  }
  const page = await graphWindow({
    source: "following",
    viewerId: userId,
    membership: authors.map((author) => [author.did, author.followedAt]),
    policy,
    signal,
    eligible: (post) => followed.has(post.author.id),
    load: async (deadline) => {
      const sample = sampledFollows([...followed], Date.now());
      const results = await Promise.allSettled(
        sample.map(async (actor) => {
          const head = await readBlueskyProfileResource(
            "author-feed",
            new URLSearchParams({ actor, limit: "5", pins: "0", tab: "posts" }),
            deadline,
            requestId,
            policy.includeExplicit,
            policy.labels
          );
          if (!("items" in head)) {
            throw new Error("Invalid author page");
          }
          return head.items
            .filter((entry) => entry.author.id === actor)
            .slice(0, 5);
        })
      );
      return {
        items: results.flatMap((result) =>
          result.status === "fulfilled" ? result.value : []
        ),
        partial: results.some((result) => result.status === "rejected"),
      };
    },
  });
  return { followed, ...page };
}
