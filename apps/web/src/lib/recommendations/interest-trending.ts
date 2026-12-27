import type { ExternalPost } from "@asm/protocols/contracts";
import { externalPostTopics } from "@asm/protocols/contracts";
import {
  isExternalTrendingPost,
  isFeedPromotion,
  externalTrendingMomentum,
  blueskyMediaIsExplicit,
  matchesAvoidedTopic,
  networkInterestScore,
} from "@asm/protocols/discovery";

import type { TrendingBlueskyTopic } from "@/components/home/sidebars/right/trending-actions";
import { safeTrendLabel } from "@/components/home/sidebars/right/trending-utils";
import { externalNetworkPostAllowed } from "@/lib/posts/network-content-policy";

import type { NetworkFeedContext } from "./network-context";

const momentum = (values: Map<string, number>) =>
  [...values.values()].reduce((sum, value) => sum + Math.min(4, value), 0);

export function isTrendingEvidence(post: ExternalPost, now: number) {
  const age = now - Date.parse(post.createdAt);
  return (
    age >= -60_000 &&
    age <= 48 * 3_600_000 &&
    isExternalTrendingPost(post) &&
    !blueskyMediaIsExplicit(post) &&
    !isFeedPromotion(post)
  );
}

// A selection alone is never evidence of a trend.
export function interestTrendingTopics(
  posts: ExternalPost[],
  context: Pick<NetworkFeedContext, "preferences" | "topicScope"> & {
    neighbors?: readonly string[];
    selected: { interests: readonly string[] };
  },
  now = Date.now()
): TrendingBlueskyTopic[] {
  const topics = new Map<
    string,
    {
      posts: Set<string>;
      interests: Set<string>;
      root: boolean;
      recentAuthors: Map<string, number>;
    }
  >();
  // Related subjects aid retrieval. Only the subject itself and its aliases substantiate its count.
  const directScope = context.topicScope && {
    ...context.topicScope,
    interests: context.topicScope.aliases ?? {},
  };
  const selected = new Set(
    context.selected.interests.map((interest) => interest.toLowerCase())
  );
  const visited = new Set<string>();
  const mentions = new Map<string, Set<string>>();
  const observations = new Map<string, { author: string; velocity: number }>();
  for (const post of posts) {
    if (
      visited.has(post.id) ||
      !isTrendingEvidence(post, now) ||
      !externalNetworkPostAllowed(post, context.preferences, context.topicScope)
    ) {
      continue;
    }
    visited.add(post.id);
    const tags = externalPostTopics(post);
    if (tags.some((tag) => !safeTrendLabel(tag))) {
      continue;
    }
    const text = post.text
      .slice(0, 4000)
      .normalize("NFKC")
      .replaceAll(/https?:\/\/\S+|@\S+/giu, " ");
    const matches = (interest: string) =>
      networkInterestScore(text, tags, [interest], directScope) > 0;
    const roots = context.selected.interests.filter(matches);
    const matched = [...roots, ...(context.neighbors ?? []).filter(matches)];
    if (!matched.length) {
      continue;
    }
    // A second author can corroborate an observed tag without writing a hashtag.
    const velocity = externalTrendingMomentum(
      post.upstreamCounts,
      (now - Date.parse(post.createdAt)) / 3_600_000
    );
    observations.set(post.id, { author: post.author.id, velocity });
    const words = text.toLowerCase().match(/[\p{L}\p{N}\p{M}_-]{4,}/gu) ?? [];
    for (const word of new Set(words.slice(0, 100))) {
      const ids = mentions.get(word) ?? new Set<string>();
      ids.add(post.id);
      mentions.set(word, ids);
    }
    // A tag identical to an ambiguous selection still has to meet its contextual qualifiers.
    for (const topic of new Set([
      ...matched,
      ...tags.filter((tag) => !selected.has(tag)),
    ])) {
      const normalized = topic.trim().toLowerCase().replace(/^#+/u, "");
      if (
        !normalized ||
        !safeTrendLabel(normalized) ||
        matchesAvoidedTopic(
          normalized,
          [normalized],
          context.preferences.avoidedTopics
        )
      ) {
        continue;
      }
      const entry = topics.get(normalized) ?? {
        interests: new Set<string>(),
        posts: new Set<string>(),
        root: false,
        recentAuthors: new Map<string, number>(),
      };
      entry.root ||= roots.some(
        (interest) => interest.toLowerCase() === normalized
      );
      // Count the strongest observation per author, so bursts from one account cannot dominate.
      entry.recentAuthors.set(
        post.author.id,
        Math.max(entry.recentAuthors.get(post.author.id) ?? 0, velocity)
      );
      entry.posts.add(post.id);
      for (const interest of matched) {
        entry.interests.add(interest);
      }
      topics.set(normalized, entry);
    }
  }
  for (const [topic, entry] of topics) {
    if (entry.root) {
      continue;
    }
    for (const id of mentions.get(topic) ?? []) {
      const observation = observations.get(id);
      if (observation) {
        const { author, velocity } = observation;
        entry.recentAuthors.set(
          author,
          Math.max(entry.recentAuthors.get(author) ?? 0, velocity)
        );
        entry.posts.add(id);
      }
    }
  }
  const evidence = new Set<string>();
  return [...topics]
    .filter(([, entry]) => entry.root || entry.recentAuthors.size >= 2)
    .toSorted(
      ([, a], [, b]) =>
        Number(b.root) - Number(a.root) ||
        b.recentAuthors.size - a.recentAuthors.size ||
        momentum(b.recentAuthors) - momentum(a.recentAuthors) ||
        b.posts.size - a.posts.size
    )
    .filter(([, entry]) => {
      if (entry.root) {
        return true;
      }
      const key = JSON.stringify([...entry.posts].toSorted());
      if (evidence.has(key)) {
        return false;
      }
      evidence.add(key);
      return true;
    })
    .slice(0, 20)
    .map(([topic, entry]) => ({
      description: `${entry.posts.size} popular ${entry.posts.size === 1 ? "post" : "posts"} in recent recommendations`,
      displayName: topic,
      link: `https://bsky.app/search?q=${encodeURIComponent(topic)}`,
      matchedInterests: [...entry.interests],
      source: "bluesky",
      topic,
      type: "bluesky_topic",
    }));
}
