import type { InventoryRow } from "./replay-inventory";
import { revisionKey } from "./replay-inventory";

export type Evidence =
  | "lexical"
  | "semantic"
  | "long"
  | "recent"
  | "relationship"
  | "fresh"
  | "momentum"
  | "unseen";
type Hit = {
  key: string;
  rank: number;
  score: number;
  confidence: number;
  evidence: Evidence;
  edition: string;
  version: 1;
};

export function observation(row: InventoryRow, now: number) {
  const samples = row.observations
    .filter((x) => x.at <= now && x.at >= row.published)
    .toSorted((a, b) => b.at - a.at);
  const [last, previous] = samples;
  if (
    !last ||
    !previous ||
    last.at <= previous.at ||
    last.likes < previous.likes
  )
    return { likes: last?.likes, pace: null };
  const elapsed = (last.at - previous.at) / 3600000;
  return {
    likes: last.likes,
    pace: (last.likes - previous.likes) / (1 + elapsed),
  };
}

export function retrieve(
  rows: readonly InventoryRow[],
  evidence: Evidence,
  score: (row: InventoryRow) => number | null,
  budget: number,
  signal?: AbortSignal
): Hit[] {
  const hits: Hit[] = [];
  for (const row of rows) {
    if (signal?.aborted) return [];
    const value = score(row);
    if (value === null || !Number.isFinite(value) || value <= 0) continue;
    hits.push({
      key: revisionKey(row),
      edition: row.edition,
      version: 1,
      rank: 0,
      score: value,
      confidence: evidence === "momentum" ? value / (value + 1) : 1,
      evidence,
    });
  }
  return hits
    .toSorted((a, b) => b.score - a.score)
    .slice(0, budget)
    .map((hit, index) => ({ ...hit, rank: index + 1 }));
}

// A replay can ablate one signal without treating two copies of a list as
// independent evidence. The budget applies after fusion in every arm.
export function fuse(
  lists: readonly Hit[][],
  edition: string,
  budget: number,
  without?: Evidence
) {
  const scores = new Map<string, number>();
  const used = new Set<string>();
  for (const hits of lists) {
    for (const hit of hits) {
      const pair = JSON.stringify([hit.evidence, hit.key]);
      if (hit.edition !== edition || hit.evidence === without || used.has(pair))
        continue;
      used.add(pair);
      scores.set(hit.key, (scores.get(hit.key) ?? 0) + 1 / (60 + hit.rank));
    }
  }
  return [...scores].toSorted((a, b) => b[1] - a[1]).slice(0, budget);
}

// The synthetic story group denotes a copy, not every post on a topic.
export function diversify(rows: readonly InventoryRow[], penalty: number) {
  const remaining = rows.map((row, index) => ({
    row,
    utility: 1 - index / rows.length,
    similarity: 0,
  }));
  const result: InventoryRow[] = [];
  while (remaining.length) {
    let best = 0;
    const marginal = (item: (typeof remaining)[number]) =>
      item.utility - penalty * item.similarity;
    for (let i = 1; i < remaining.length; i += 1) {
      if (marginal(remaining[i]) > marginal(remaining[best])) best = i;
    }
    const [chosen] = remaining.splice(best, 1);
    result.push(chosen.row);
    for (const item of remaining) {
      const similarity =
        item.row.story === chosen.row.story
          ? 1
          : item.row.source === chosen.row.source &&
              item.row.actor === chosen.row.actor
            ? 0.5
            : 0;
      item.similarity = Math.max(item.similarity, similarity);
    }
  }
  return result;
}

export function supplyEstimate(
  attempts: readonly { at: number; cost: number; stories: string[] }[],
  now: number
) {
  let work = 0;
  const stories = new Map<string, number>();
  for (const attempt of attempts) {
    if (attempt.at > now || !Number.isFinite(attempt.cost) || attempt.cost <= 0)
      continue;
    const weight = Math.exp((attempt.at - now) / 900000);
    work += weight * attempt.cost;
    for (const story of attempt.stories)
      stories.set(story, Math.max(stories.get(story) ?? 0, weight));
  }
  const effective = [...stories.values()].reduce((a, b) => a + b, 0);
  return {
    work,
    distinct: stories.size,
    supported: work > 0,
    estimate: (effective + 1) / (work + 4),
    uncertainty: 1 / Math.sqrt(work + 4),
  };
}
