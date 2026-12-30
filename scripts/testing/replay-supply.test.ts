import { expect, test } from "bun:test";

import { generate } from "./replay-fixtures";
import { planSupply, compareSupply } from "./replay-supply";
import type { Opportunity, Attempt } from "./replay-supply";
const { rows, now } = generate("cold", "latest", 7);
const source: Opportunity = {
  origin: "one",
  operation: "sample",
  corroborated: true,
  availableAt: now - 3600000,
  blockedUntil: 0,
  cost: 1,
};
const peer = { ...source, origin: "two" };
const attempt: Attempt = {
  ...source,
  at: now - 1,
  rows: [rows[1], rows[1], rows[11], rows[17], rows[22], rows[23]],
};
test("supply credits only visible independent stories with evidence available when sampled", () => {
  const selected = planSupply([source], [attempt], now, 1);
  expect(selected[0].distinct).toBe(1);
  const unsupported = planSupply(
    [source],
    [
      { ...attempt, operation: "verify" },
      { ...attempt, at: now + 1 },
    ],
    now,
    1
  );
  expect(unsupported[0].supported).toBe(false);
  const early = planSupply(
    [source],
    [{ ...attempt, at: rows[1].discovered }],
    now,
    1
  );
  expect(early[0].distinct).toBe(0);
});
test("respect budget, independent proof, cooling down, missing health and one worker per host", () => {
  const blocked = [
    { ...source, blockedUntil: now + 1 },
    { ...source, corroborated: false },
    { ...source, cost: NaN },
    { ...source, availableAt: now + 1 },
    { ...source, cost: 3 },
    { ...source, blockedUntil: NaN },
  ];
  expect(planSupply(blocked, [], now, 2)).toEqual([]);
  expect(
    planSupply(
      [source, source, { ...source, operation: "verify" }, peer],
      [],
      now,
      3
    )
  ).toHaveLength(2);
  expect(planSupply([source, peer], [], now, 0)).toEqual([]);
  expect(planSupply([source], [], now, 1, 0)).toEqual([]);
});
test("allow one recovered operation a turn without resetting an unrelated operation", () => {
  const active = { ...attempt, at: now - 10 };
  const stale = { ...attempt, origin: "two", at: now - 900001, rows: [] };
  const chosen = planSupply([source, peer], [active, stale], now, 1);
  expect(chosen[0].origin).toBe(peer.origin);
  expect(chosen[0].reason).toBe("probe");
  expect(
    planSupply([source, peer], [active, { ...stale, at: now - 20 }], now, 1)[0]
      .origin
  ).toBe(source.origin);
});
test("a repeated story cannot inflate the yield of a second sampler", () => {
  const observations = [
    { ...attempt, at: now - 5 },
    { ...attempt, origin: "two", at: now - 1 },
  ];
  const decisions = planSupply([peer, source], observations, now, 2);
  expect(decisions.find((item) => item.origin === "two")?.distinct).toBe(0);
  expect(planSupply([source, peer], observations.toReversed(), now, 2)).toEqual(
    decisions
  );
});
test("the comparison is reproducible, reports missing support and charges failed attempts", () => {
  const report = compareSupply();
  expect(report).toEqual(compareSupply());
  expect(report.proposed.cost).toBeLessThanOrEqual(report.budget);
  expect(report.control.cost).toBeLessThanOrEqual(report.budget);
  expect(report.proposed.failures).toBeGreaterThan(0);
  expect(report.proposed.distinct).toBeGreaterThan(0);
  expect(report.unpaired).toBeGreaterThan(0);
});
