import type { UserProfile } from "@asm/db";
import { mergeTopicWeights } from "@asm/protocols/contracts";

import { containsTopic } from "./topic-match";

export function createSuggestionScorer(profile: UserProfile) {
  const positive = mergeTopicWeights(
    profile.tagWeights,
    profile.topicAffinities,
    profile.sessionTagWeights,
    profile.expandedEntityWeights
  );
  const negative = mergeTopicWeights(profile.negativeTagWeights);
  const boosts = Object.entries(positive).map(
    ([topic, weight]) => [topic, Math.log1p(Math.max(0, weight))] as const
  );
  const penalties = Object.entries(negative).map(
    ([topic, weight]) => [topic, Math.log1p(Math.max(0, weight)) * 3] as const
  );
  return (text: string, topics: string[], author: string) => {
    const haystack = text.normalize("NFKC").toLowerCase();
    const declared = new Set(topics.map((topic) => topic.toLowerCase()));
    const match = (topic: string) =>
      declared.has(topic) ? 2 : Number(containsTopic(haystack, topic));
    let score =
      Math.log1p(
        Math.max(
          0,
          profile.authorWeights[author] ??
            profile.authorWeights[author.replace(/^asm:/, "")] ??
            0
        )
      ) * 3;
    for (const [topic, weight] of boosts) {
      score += match(topic) * weight;
    }
    for (const [topic, weight] of penalties) {
      score -= match(topic) * weight;
    }
    score -=
      Math.log1p(Math.max(0, profile.negativeAuthorWeights?.[author] ?? 0)) * 5;
    return score;
  };
}
