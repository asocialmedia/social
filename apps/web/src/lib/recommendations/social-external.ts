import { networkSocialCandidates } from "@asm/db";
import type { ExternalPost } from "@asm/protocols/contracts";

import { currentPosts } from "@/lib/protocols/current-inventory";
import { readBlueskyPosts } from "@/lib/protocols/service";

import { graphWindow } from "./graph-window";
import type { GraphPolicy } from "./graph-window";

export async function socialExternalRecommendations(
  viewerId: string,
  includeCandidates: boolean,
  signal: AbortSignal,
  requestId: string,
  policy: GraphPolicy
) {
  const social = await networkSocialCandidates(viewerId);
  const byId = new Map(social.external.map((entry) => [entry.id, entry]));
  let items: ExternalPost[] = [];
  let partial = false;
  if (includeCandidates && social.external.length) {
    const ids = social.external
      .toSorted((first, second) => second.weight - first.weight)
      .slice(0, 25)
      .map((entry) => entry.id);
    ({ items, partial } = await graphWindow({
      source: "amplifications",
      viewerId,
      membership: ids,
      policy,
      signal,
      eligible: (post) => ids.includes(post.id),
      local: () => currentPosts(ids, policy.includeExplicit),
      load: async (deadline) => ({
        items: await readBlueskyPosts(
          ids,
          deadline,
          requestId,
          true,
          false,
          policy.includeExplicit,
          policy.labels
        ),
        partial: false,
      }),
    }));
  }
  return {
    annotate: (post: ExternalPost): ExternalPost => ({
      ...post,
      recommendationSources: byId.get(post.id)?.sources,
    }),
    items,
    partial,
    weights: new Map(social.external.map((entry) => [entry.id, entry.weight])),
  };
}
