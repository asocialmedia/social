import { setSystemTime } from "bun:test";

import { replay } from "./replay-feed";
import { cohorts, generate } from "./replay-fixtures";
import { identity, reconcile } from "./replay-inventory";
import { observation } from "./replay-policies";
import { relativeEvidence } from "./replay-relative";

// Compare the same eligible order before page bounds, with no writes and
// no changes to live Trending gates, ordering or previous exposure state.
const comparisons = [];
for (const mode of ["personalized", "trending"] as const) {
  for (const cohort of cohorts) {
    const history = generate(cohort, mode, 7);
    const current = generate(cohort, mode, 7, "holdout");
    setSystemTime(current.now);
    const baseline = await replay(current);
    const index = reconcile(current.rows, current.now);
    const started = performance.now();
    const items = baseline.ranked.map((id, rank) => {
      const row = index.get(id)!;
      const evidence = relativeEvidence(
        history.rows,
        history.now,
        row,
        current.now
      );
      const adjustment =
        (evidence?.count?.contribution ?? 0) +
        (evidence?.momentum?.contribution ?? 0);
      return {
        id: identity(row),
        source: row.source,
        story: row.story,
        rank,
        evidence,
        adjustedRank: rank - adjustment,
        published: row.published,
        likes: observation(row, current.now).likes ?? 0,
      };
    });
    const costMs = performance.now() - started;
    const heads = (ordered: typeof items) => {
      const top = ordered.slice(0, 20);
      return {
        size: top.length,
        distinct: new Set(top.map((a) => a.story)).size,
        displaced: top.filter((a) => a.rank >= 20).map((a) => a.id),
        changed: top.filter((a, i) => a.rank !== i).length,
        mastodon: top.filter((a) => a.source === "mastodon").length,
      };
    };
    comparisons.push({
      mode,
      cohort,
      candidates: items.length,
      costMs,
      counterSupport: items.filter((item) => item.evidence?.count).length,
      paceSupport: items.filter((item) => item.evidence?.momentum).length,
      control: heads(items),
      relative: heads(
        items.toSorted((a, b) => a.adjustedRank - b.adjustedRank)
      ),
      popularity: heads(items.toSorted((a, b) => b.likes - a.likes)),
      chronological: heads(items.toSorted((a, b) => b.published - a.published)),
      example: items.find((item) => item.evidence)?.evidence ?? null,
    });
  }
}
console.log(JSON.stringify(comparisons, null, 2));
