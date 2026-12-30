import { expect, test } from "bun:test";

import { generate } from "./replay-fixtures";
import { relativeEvidence } from "./replay-relative";

const earlier = generate("cold", "personalized", 7);
const later = generate("cold", "personalized", 7, "holdout");
const row = earlier.rows[2];
const candidate = later.rows[2];

test("counter references require earlier, independent, comparable public examples", () => {
  const score = relativeEvidence([row], earlier.now, candidate, later.now);
  expect(score?.count?.support).toBe(1);
  expect(score?.momentum?.support).toBe(1);
  expect(
    relativeEvidence(
      [
        row,
        row,
        { ...row, id: "copy" },
        { ...row, story: "copy", id: "third" },
      ],
      earlier.now,
      candidate,
      later.now
    )
  ).toEqual(score);
  expect(
    relativeEvidence(
      [row, { ...row, withdrawn: true }],
      earlier.now,
      candidate,
      later.now
    )
  ).toBeNull();
  expect(relativeEvidence([row], later.now, candidate, later.now)).toBeNull();
  for (const unsupported of [
    { ...row, edition: candidate.edition },
    { ...row, source: "mastodon" as const },
    { ...row, story: candidate.story },
    { ...row, published: row.published - 7200000 },
    { ...row, scope: "restricted" as const },
    { ...row, verified: earlier.now + 1 },
  ])
    expect(
      relativeEvidence([unsupported], earlier.now, candidate, later.now)
    ).toBeNull();
});

test("corrections suppress momentum and future snapshots cannot affect a decision", () => {
  const rate = (likes: number) =>
    relativeEvidence(
      [row],
      earlier.now,
      {
        ...candidate,
        observations: [
          { at: later.now - 100000, likes: 10 },
          { at: later.now - 10, likes },
          { at: later.now + 10, likes: 9999 },
        ],
      },
      later.now
    );
  expect(
    relativeEvidence(
      [row],
      earlier.now,
      {
        ...candidate,
        observations: [
          ...candidate.observations,
          { at: later.now - 1000, likes: 1234 },
        ],
      },
      later.now
    )
  ).toBeNull();
  expect(rate(8)?.momentum).toBeNull();
  expect(rate(8)?.count?.actual).toBe(8);
  expect(rate(10)?.momentum?.actual).toBe(0);
  expect(rate(1000000)?.count?.contribution).toBeLessThan(0.12);
  expect(rate(1000000)?.count?.percentile).toBe(1);
});
