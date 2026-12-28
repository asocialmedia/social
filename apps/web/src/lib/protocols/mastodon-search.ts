import {
  redis,
  hiddenExternalTargets,
  promotionPolicy,
  filterExternalMediaSafety,
  externalPostStates,
} from "@asm/db";
import {
  DISCOVERY_WATCH_CHANNEL,
  isFeedPromotion,
  hasHashtag,
  filterExternalRecommendations,
} from "@asm/protocols/discovery";

import { readExternalFeedback } from "./feedback";
import { readMastodonCandidates } from "./mastodon-candidates";

// Search the same short-lived public inventory locally. Never include the query in a watch.
export async function eligibleMastodonInventory(
  viewer: string | undefined,
  signal: AbortSignal,
  watch = true
) {
  if (process.env.ASM_MASTODON_READS === "0") {
    return [];
  }
  if (watch) {
    void redis
      .publish(
        DISCOVERY_WATCH_CHANNEL,
        JSON.stringify({
          federated: true,
          mastodonOnly: true,
          content: "all",
          explicit: false,
          locale: "all",
          mode: "latest",
          topics: [],
        })
      )
      .catch(() => null);
  }
  const [inventory, excluded] = await Promise.all([
    readMastodonCandidates(redis, signal),
    viewer ? readExternalFeedback(viewer) : new Set<string>(),
  ]);
  const candidates = filterExternalRecommendations(inventory, excluded).filter(
    (post) => !isFeedPromotion(post)
  );
  const [hidden, policy, classified] = await Promise.all([
    hiddenExternalTargets(
      candidates.flatMap((post) => [post.id, post.author.id])
    ),
    promotionPolicy(candidates, viewer),
    filterExternalMediaSafety(candidates, {
      feed: true,
      includeExplicit: false,
    }),
  ]);
  const visible = classified.filter(
    (post) =>
      !hidden.has(post.author.id) &&
      !hidden.has(post.id) &&
      !policy.suppressed.has(post.id)
  );
  return visible;
}
export async function mastodonMatches(
  query: string,
  kind: "all" | "user" | "post" | "tag",
  viewer: string | undefined,
  signal: AbortSignal
) {
  const visible = await eligibleMastodonInventory(viewer, signal);
  const terms = query.toLowerCase().replace(/^@/u, "").split(/\s+/u);
  const matches = (value: string) =>
    terms.every((term) => value.toLowerCase().includes(term));
  const profiles =
    kind === "post" || kind === "tag"
      ? []
      : [
          ...new Map(
            visible.map((post) => [post.author.id, post.author])
          ).values(),
        ]
          .filter((author) => matches(`${author.handle} ${author.displayName}`))
          .slice(0, 6);
  const posts =
    kind === "user"
      ? []
      : visible
          .filter((post) =>
            kind === "tag"
              ? hasHashtag(post, query)
              : matches(
                  [post.text, post.author.handle, ...(post.tags ?? [])].join(
                    " "
                  )
                )
          )
          .slice(0, kind === "tag" ? 24 : 6);
  const states = await externalPostStates(
    posts.map((post) => post.id),
    viewer
  );
  return {
    profiles,
    posts: posts.map((post) => ({ ...post, asm: states.get(post.id) })),
  };
}
