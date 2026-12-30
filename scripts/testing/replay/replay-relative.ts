import type { InventoryRow } from "./replay-inventory";
import {
  identity,
  mediaLoss,
  readiness,
  reconcile,
  revisionKey,
} from "./replay-inventory";

// A counter snapshot can be much older than its card. Compare at the
// snapshot's age, using only the most recent two independent measurements.
function measured(row: InventoryRow, cutoff: number) {
  const samples = row.observations
    .filter((s) => s.at >= row.published && s.at <= cutoff)
    .toSorted((a, b) => b.at - a.at);
  const unique = new Map<number, number>();
  for (const sample of samples) {
    if (unique.has(sample.at) && unique.get(sample.at) !== sample.likes)
      return null;
    unique.set(sample.at, sample.likes);
  }
  const [last, previous] = [...unique].map(([at, likes]) => ({ at, likes }));
  if (!last) return null;
  const age = Math.floor(Math.log2(1 + (last.at - row.published) / 3_600_000));
  const interval = previous ? last.at - previous.at : 0;
  const pace =
    previous && interval >= 60_000 && last.likes >= previous.likes
      ? (last.likes - previous.likes) / (1 + interval / 3_600_000)
      : null;
  return { age, likes: last.likes, pace };
}

export function relativeEvidence(
  history: readonly InventoryRow[],
  cutoff: number,
  candidate: InventoryRow,
  now: number
) {
  const observed = measured(candidate, now);
  if (
    !observed ||
    cutoff >= now ||
    readiness(candidate, now) ||
    mediaLoss(candidate, now)
  )
    return null;
  const stories = new Set<string>();
  const actors = new Set<string>();
  const cohort = [];
  for (const row of reconcile(history, cutoff).values()) {
    if (
      readiness(row, cutoff) ||
      mediaLoss(row, cutoff) ||
      row.edition === candidate.edition ||
      row.story === candidate.story ||
      identity(row) === identity(candidate) ||
      row.source !== candidate.source ||
      row.format !== candidate.format ||
      stories.has(row.story) ||
      actors.has(row.actor)
    )
      continue;
    const sample = measured(row, cutoff);
    if (!sample || sample.age !== observed.age) continue;
    actors.add(row.actor);
    stories.add(row.story);
    cohort.push(sample);
  }
  if (!cohort.length) return null;
  function residual(values: number[], actual: number | null) {
    if (!values.length || actual === null) return null;
    const logs = values.map((v) => Math.log1p(v));
    const expected = logs.reduce((a, b) => a + b, 0) / logs.length;
    const below = values.filter((v) => v < actual).length;
    const equal = values.filter((v) => v === actual).length;
    const confidence = values.length / (values.length + 8);
    const delta = Math.log1p(actual) - expected;
    return {
      support: values.length,
      expectedLog: expected,
      actual,
      delta,
      confidence,
      percentile: (below + equal / 2) / values.length,
      contribution: confidence * Math.tanh(delta),
    };
  }
  return {
    version: 1,
    key: revisionKey(candidate),
    ageBucket: observed.age,
    count: residual(
      cohort.map((r) => r.likes),
      observed.likes
    ),
    momentum: residual(
      cohort.flatMap((r) => (r.pace === null ? [] : [r.pace])),
      observed.pace
    ),
  };
}
