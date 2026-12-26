import {
  matchesAvoidedTopic,
  normalizeInterest,
  scopedNetworkPreferences,
} from "@asm/protocols/discovery";
import { uniqueArticles } from "@asm/ui/lib/world-stories";
import type { WorldStory, WorldEntry } from "@asm/ui/lib/world-stories";

import type { NetworkFeedContext } from "@/lib/recommendations/network-context";

// Only equate explicit publisher labels. Do not infer interests from prose or domains.
const equivalents = new Map([
  ["tech", "technology"],
  ["ai", "artificial intelligence"],
  ["ai (artificial intelligence)", "artificial intelligence"],
  ["games", "gaming"],
  ["video games", "gaming"],
  ["video gaming", "gaming"],
  ["sci fi", "science fiction"],
  ["cyber security", "cybersecurity"],
]);
function normalize(value: string) {
  const label = normalizeInterest(value).replaceAll(/[-_]+/gu, " ");
  return equivalents.get(label) ?? label;
}
function metadataLabels(tags: string[]) {
  const labels = new Set<string>();
  for (const tag of tags) {
    labels.add(normalize(tag));
    for (const part of tag.split(/\s+\/\s+|\s*>\s*/u)) {
      labels.add(normalize(part));
    }
  }
  return [...labels].filter(Boolean);
}

export function rankArticles(
  items: WorldStory[],
  context: NetworkFeedContext | undefined,
  opens: Record<string, number>,
  votes: Map<string, number>,
  now: number,
  home: boolean
) {
  const topicScope = context?.topicScope;
  const avoided = context
    ? scopedNetworkPreferences(context.preferences, topicScope).avoidedTopics
    : [];
  const excluded = new Set(avoided.map(normalize));
  const languages = context?.preferences.contentLanguages;
  if (home && languages?.length && !languages.includes("en")) {
    return [];
  }
  const weights = {
    ...context?.profile.tagWeights,
    ...context?.profile.sessionTagWeights,
  };
  const interests = context?.selected.interests.length
    ? context.selected.interests
    : Object.keys(weights)
        .filter((tag) => weights[tag] > 0)
        .toSorted((a, b) => weights[b] - weights[a])
        .slice(0, 32);
  const terms = new Map<string, string>();
  for (const interest of interests) {
    for (const alias of [
      ...(topicScope?.aliases?.[interest] ?? []),
      ...(topicScope?.interests[interest] ?? []),
    ]) {
      terms.set(normalize(alias), interest);
    }
  }
  for (const interest of interests) {
    terms.set(normalize(interest), interest);
  }
  const ranked: { item: WorldEntry; score: number }[] = [];
  for (const item of items) {
    const labels = metadataLabels(item.tags);
    if (
      labels.some((label) => excluded.has(label)) ||
      votes.get(item.key) === -1 ||
      matchesAvoidedTopic(`${item.title} ${item.summary}`, item.tags, avoided)
    ) {
      continue;
    }
    const age = Math.max(0, now - item.published) / 3_600_000;
    if (home && (age > 168 || item.published > now + 300_000)) {
      continue;
    }
    const matched = [
      ...new Set(
        labels
          .map((tag) => terms.get(tag))
          .filter((tag): tag is string => Boolean(tag))
      ),
    ];
    if (
      home &&
      (!matched.length ||
        matchesAvoidedTopic("", labels, [
          "nsfw",
          "adult",
          "explicit",
          "hentai",
          "pornography",
        ]))
    ) {
      continue;
    }
    const affinity = matched.reduce(
      (total, tag) =>
        total + 1 + Math.max(-0.5, Math.min(1, weights[tag] ?? 0)),
      0
    );
    const score =
      (1 +
        Math.min(4, affinity) * 2 +
        Math.min(1, Math.log1p(opens[item.key] ?? 0) / 5)) /
      (1 + age / 36);
    ranked.push({ item: { ...item, matched }, score });
  }
  // Compare only each outlet’s highest-scoring remaining article. A short cooldown
  // avoids runs of one publication without forcing old stories into every round.
  const scores = new Map(ranked.map(({ item, score }) => [item.key, score]));
  const pool = uniqueArticles(
    ranked.toSorted((a, b) => b.score - a.score).map((row) => row.item)
  );
  const queues = Map.groupBy(pool, (item) => item.source);
  const output: WorldEntry[] = [];
  const last = new Map<string, number>();
  const counts = new Map<string, number>();
  const topics = new Map<string, number>();
  while (queues.size) {
    let best: WorldEntry | undefined;
    let high = -1;
    for (const [source, queue] of queues) {
      const [candidate] = queue;
      const gap = output.length - (last.get(source) ?? -100);
      const penalty = gap <= 1 ? 0.08 : Math.min(1, gap / 5);
      const repeats = candidate.matched?.length
        ? Math.min(...candidate.matched.map((topic) => topics.get(topic) ?? 0))
        : 0;
      const weighted =
        ((scores.get(candidate.key) ?? 0) * penalty) /
        Math.sqrt(1 + (counts.get(source) ?? 0) + repeats);
      if (weighted > high) {
        best = candidate;
        high = weighted;
      }
    }
    if (!best) {
      break;
    }
    const { source } = best;
    last.set(source, output.length);
    counts.set(source, (counts.get(source) ?? 0) + 1);
    for (const topic of best.matched ?? []) {
      topics.set(topic, (topics.get(topic) ?? 0) + 1);
    }
    output.push(best);
    const queue = queues.get(source);
    queue?.shift();
    if (!queue?.length) {
      queues.delete(source);
    }
  }
  return output;
}
