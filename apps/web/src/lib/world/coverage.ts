import { uniqueArticles } from "@asm/ui/lib/world-stories";
import type { WorldEntry } from "@asm/ui/lib/world-stories";

import { safeTrendLabel } from "@/components/home/sidebars/right/trending-utils";

const hour = 3_600_000;
const generic =
  /^(?:news|world|science|business|tech|technology|sports|politics|entertainment|top stories|features?|reviews?|opinion|analysis|general|updates?|articles?|uncategorized|latest|video|podcast|sponsored|press releases?|international|other|us|home|all)$/iu;

function usableLabel(tag: string) {
  return (
    tag.length >= 3 &&
    tag.length <= 54 &&
    /^[\p{L}\p{N}][\p{L}\p{N} &.'+-]*$/u.test(tag) &&
    !generic.test(tag) &&
    safeTrendLabel(tag)
  );
}

// One vote per distinct headline. A fast wire can supply volume, but not
// independent confirmation. Compare the latest 12 hours with the prior 36.
export function recentCoverage(stories: WorldEntry[], now: number) {
  return supportedCoverage(coverageGroups(stories, now), now);
}

export function coverageGroups(stories: WorldEntry[], now: number) {
  return groupDistinctArticles(uniqueArticles(stories), now);
}

// Only accept rows from the existing URL, headline and key deduplication pass.
export function groupDistinctArticles(stories: WorldEntry[], now: number) {
  const groups = new Map<string, WorldEntry[]>();
  const seen = new Set<string>();
  for (const story of stories) {
    const headline = story.title
      .normalize("NFKC")
      .toLowerCase()
      .replaceAll(/[^\p{L}\p{N}]/gu, "");
    if (
      !headline ||
      !Number.isFinite(story.published) ||
      seen.has(headline) ||
      story.published < now - 48 * hour ||
      story.published > now + 60_000
    ) {
      continue;
    }
    seen.add(headline);
    // Related interests help retrieval, but a label must appear in the
    // publisher's own words to count toward a trend.
    const title = ` ${story.title
      .normalize("NFKC")
      .toLowerCase()
      .replaceAll(/[^\p{L}\p{N}+#]+/gu, " ")} `;
    const direct = (story.matched ?? []).filter((term) =>
      title.includes(` ${term.normalize("NFKC").toLowerCase()} `)
    );
    const tags = [...direct, ...story.tags.slice(0, 12)];
    for (const tag of new Set(
      tags.map((label) => label.normalize("NFKC").trim().toLowerCase())
    )) {
      if (usableLabel(tag)) {
        const rows = groups.get(tag) ?? [];
        rows.push(story);
        groups.set(tag, rows);
      }
    }
  }
  return groups;
}

export function supportedCoverage(
  groups: Map<string, WorldEntry[]>,
  now: number,
  eligible?: ReadonlySet<string>
) {
  const topics = [];
  for (const [topic, articles] of groups) {
    const rows = eligible
      ? articles.filter((row) => eligible.has(row.key))
      : articles;
    const publishers = new Set(rows.map((row) => row.source)).size;
    const recent = rows.filter(
      (row) => row.published >= now - 12 * hour
    ).length;
    if (
      rows.length < 2 ||
      (publishers < 2 && (recent < 2 || rows.length < 3))
    ) {
      continue;
    }
    const pace = (1 + recent) / (1 + (rows.length - recent) / 3);
    const latest = rows.toSorted((a, b) => b.published - a.published);
    const age = Math.max(0, now - latest[0].published) / hour;
    const strength =
      (Math.log1p(rows.length) *
        Math.sqrt(publishers) *
        (1 + Math.min(3, pace))) /
      (1 + age / 12);
    topics.push({ topic, rows: latest, publishers, strength, recent });
  }
  return topics.toSorted(
    (a, b) => b.strength - a.strength || a.topic.localeCompare(b.topic)
  );
}

// A sustained burst can have multiple updates. Admit at most three distinct
// reporting windows per outlet, keeping the most recent example strongest.
export function coverageScores(topics: ReturnType<typeof recentCoverage>) {
  const scores = new Map<string, number>();
  for (const { rows, strength, recent } of topics) {
    const used = new Map<string, number[]>();
    for (const row of rows) {
      const times = used.get(row.source) ?? [];
      if (
        times.length >= 3 ||
        (times.length > 0 &&
          (recent < 6 ||
            rows[0].published - row.published > 12 * hour ||
            (times.at(-1) ?? row.published) - row.published < 3 * hour))
      ) {
        continue;
      }
      times.push(row.published);
      used.set(row.source, times);
      scores.set(
        row.key,
        Math.max(scores.get(row.key) ?? 0, Math.log1p(strength) / times.length)
      );
    }
  }
  return scores;
}
