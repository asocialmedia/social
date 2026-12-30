import { generate } from "./replay-fixtures";
import { mediaLoss, readiness, reconcile } from "./replay-inventory";
import type { InventoryRow } from "./replay-inventory";
import { supplyEstimate } from "./replay-policies";

export interface Opportunity {
  origin: string;
  operation: "sample" | "verify";
  availableAt: number;
  blockedUntil: number;
  corroborated: boolean;
  cost: number;
}
export interface Attempt extends Opportunity {
  at: number;
  rows: InventoryRow[];
}
const route = (entry: Opportunity) =>
  JSON.stringify([entry.origin, entry.operation]);
const valid = (entry: Opportunity, now: number) =>
  entry.corroborated &&
  entry.availableAt <= now &&
  entry.blockedUntil <= now &&
  Number.isFinite(entry.cost) &&
  entry.cost > 0;
const probeInterval = 900000;

function credited(attempts: readonly Attempt[], now: number) {
  const seen = new Set<string>();
  const ordered = attempts
    .filter((attempt) => valid(attempt, attempt.at) && attempt.at <= now)
    .toSorted(
      (left, right) =>
        left.at - right.at || route(left).localeCompare(route(right))
    );
  return ordered.map((attempt) => {
    const stories: string[] = [];
    for (const row of reconcile(attempt.rows, attempt.at).values()) {
      if (
        row.source !== "mastodon" ||
        row.evidence !== "origin" ||
        readiness(row, attempt.at) ||
        mediaLoss(row, attempt.at) ||
        seen.has(attempt.operation + ":" + row.story)
      )
        continue;
      stories.push(row.story);
      seen.add(attempt.operation + ":" + row.story);
    }
    return {
      at: attempt.at,
      cost: attempt.cost,
      route: route(attempt),
      stories,
    };
  });
}

// No provider calls. The caller supplies only public, independently corroborated routes.
export function planSupply(
  options: readonly Opportunity[],
  history: readonly Attempt[],
  now: number,
  budget: number,
  workers = 2
) {
  if (
    !Number.isSafeInteger(now) ||
    !Number.isFinite(budget) ||
    budget <= 0 ||
    !Number.isSafeInteger(workers) ||
    workers <= 0
  )
    return [];
  const attempts = credited(history, now);
  const groups = Map.groupBy(attempts, (attempt) => attempt.route);
  const scored = options
    .filter((entry) => valid(entry, now) && entry.cost <= budget)
    .map((entry) => {
      const samples = groups.get(route(entry)) ?? [];
      const stats = supplyEstimate(samples, now);
      const last = samples.at(-1)?.at ?? Number.NEGATIVE_INFINITY;
      return {
        ...entry,
        ...stats,
        last,
        score: stats.estimate + 0.1 * stats.uncertainty,
      };
    });
  const priority = scored.toSorted(
    (left, right) =>
      right.score - left.score || route(left).localeCompare(route(right))
  );
  const probe = priority
    .filter((entry) => now - entry.last >= probeInterval)
    .toSorted((a, b) => a.last - b.last || route(a).localeCompare(route(b)))[0];
  const selected = [];
  const busy = new Set<string>();
  let remaining = budget;
  for (const entry of probe ? [probe, ...priority] : priority) {
    if (selected.length >= workers) break;
    if (busy.has(entry.origin) || entry.cost > remaining) continue;
    busy.add(entry.origin);
    remaining -= entry.cost;
    selected.push({
      ...entry,
      last: Number.isFinite(entry.last) ? entry.last : null,
      reason: entry === probe ? "probe" : "estimate",
    });
  }
  return selected;
}

export function compareSupply() {
  const { now, rows } = generate("multi", "personalized", 7, "holdout");
  const turns = 48;
  const perTurn = 3;
  const options: Opportunity[] = Array.from({ length: 6 }, (_, i) => ({
    origin: "peer_" + i,
    operation: "sample",
    availableAt: now,
    blockedUntil: i === 4 ? now + 300000 : 0,
    corroborated: i !== 5,
    cost: i === 3 ? 2 : 1,
  }));
  // This synthetic outcome table is the only place where the unchosen arm is observable.
  const sample = (entry: Opportunity, turn: number): Attempt => {
    const at = now + turn * 30000;
    const i = options.findIndex((option) => option.origin === entry.origin);
    const failed = (turn + i) % 7 === 0;
    const size = failed ? 0 : [1, 3, 2, 4, 2][i];
    return {
      ...entry,
      at,
      rows: Array.from({ length: size }, (_, j): InventoryRow => ({
        ...rows[1],
        id: "record_" + turn + "_" + i + "_" + j,
        actor: "actor_" + i,
        story:
          "story_" +
          Math.floor(turn / 2) +
          "_" +
          (j === 0 ? "shared" : i + "_" + j),
        published: at - 60000,
        discovered: at - 500,
        verified: at - 100,
        expires: at + 900000,
        withdrawn: (turn + i + j) % 11 === 0,
        observations: [],
      })),
    };
  };
  function run(adaptive: boolean) {
    const history: Attempt[] = [];
    const chosen = new Set<string>();
    for (let turn = 0; turn < turns; turn++) {
      const at = now + turn * 30000;
      const rotated = [
        ...options.slice(turn % options.length),
        ...options.slice(0, turn % options.length),
      ];
      const picks = adaptive
        ? planSupply(options, history, at, perTurn)
        : rotated.filter((entry) => valid(entry, at)).slice(0, 2);
      for (const pick of picks) {
        history.push(sample(pick, turn));
        chosen.add(turn + ":" + route(pick));
      }
    }
    const cost = history.reduce((total, entry) => total + entry.cost, 0);
    const distinct = credited(history, now + turns * 30000).reduce(
      (total, attempt) => total + attempt.stories.length,
      0
    );
    return {
      chosen,
      summary: {
        cost,
        distinct,
        attempts: history.length,
        failures: history.filter((entry) => !entry.rows.length).length,
        yieldPerUnit: distinct / cost,
        origins: new Set(history.map((entry) => entry.origin)).size,
      },
    };
  }
  const control = run(false);
  const proposed = run(true);
  return {
    turns,
    budget: turns * perTurn,
    control: control.summary,
    proposed: proposed.summary,
    unpaired: [...proposed.chosen].filter((key) => !control.chosen.has(key))
      .length,
  };
}
if (import.meta.main) console.log(JSON.stringify(compareSupply()));
