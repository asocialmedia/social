import {
  redis,
  hiddenExternalTargets,
  promotionPolicy,
  filterExternalMediaSafety,
  externalPostStates,
} from "@asm/db";
import type { ExternalPost } from "@asm/protocols/contracts";
import {
  DISCOVERY_WATCH_CHANNEL,
  isFeedPromotion,
  hasHashtag,
  filterExternalRecommendations,
} from "@asm/protocols/discovery";

import { readExternalFeedback } from "./feedback";
import { readMastodonCandidates } from "./mastodon-candidates";
import { mastodonSearchPlan } from "./mastodon-search-plan";
import { readMastodonResource } from "./mastodon-service";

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
  return eligiblePosts(inventory, excluded, viewer);
}
async function eligiblePosts(
  inventory: ExternalPost[],
  excluded: Set<string>,
  viewer: string | undefined
) {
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
  signal: AbortSignal,
  selected = false
) {
  const plan = mastodonSearchPlan(query, kind, selected);
  const [inventory, live, excluded] = await Promise.all([
    eligibleMastodonInventory(viewer, signal),
    plan && process.env.ASM_MASTODON_READS !== "0"
      ? readMastodonResource(
          plan,
          AbortSignal.any([signal, AbortSignal.timeout(3000)])
        ).catch(() => null)
      : null,
    viewer && plan ? readExternalFeedback(viewer, true) : new Set<string>(),
  ]);
  signal.throwIfAborted();
  const fresh = live?.items.length
    ? await eligiblePosts(live.items, excluded, viewer)
    : [];
  const matchingLive = fresh.filter(
    (post) =>
      plan?.scope === "instance" ||
      (plan?.scope === "tag" && hasHashtag(post, plan.term))
  );
  const liveAuthors = live?.profiles ?? [];
  const hidden = liveAuthors.length
    ? await hiddenExternalTargets(liveAuthors.map((author) => author.id))
    : new Set<string>();
  const visible = [
    ...matchingLive,
    ...inventory.filter(
      (post) => !live?.items.some((current) => current.id === post.id)
    ),
  ];
  const terms = query.toLowerCase().replace(/^@/u, "").split(/\s+/u);
  const matches = (value: string) =>
    terms.every((term) => value.toLowerCase().includes(term));
  const profiles =
    kind === "post" || kind === "tag"
      ? []
      : [
          ...new Map(
            [
              ...liveAuthors,
              ...visible
                .map((post) => post.author)
                .filter(
                  (author) =>
                    !liveAuthors.some((current) => current.id === author.id)
                ),
            ].map((author) => [author.id, author])
          ).values(),
        ]
          .filter(
            (author) =>
              !hidden.has(author.id) &&
              !excluded.has(`author:${author.id}`) &&
              (liveAuthors.some((candidate) => candidate.id === author.id) ||
                matches(`${author.handle} ${author.displayName}`))
          )
          .slice(0, 6);
  const posts =
    kind === "user"
      ? []
      : visible
          .filter(
            (post) =>
              matchingLive.includes(post) ||
              (kind === "tag"
                ? hasHashtag(post, query)
                : matches(
                    [post.text, post.author.handle, ...(post.tags ?? [])].join(
                      " "
                    )
                  ))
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
