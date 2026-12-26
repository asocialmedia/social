import { test, expect } from "bun:test";

import { evaluateVerdicts } from "./accuracy";

test("candidate gates reject incomplete, repeated and unsafe results", () => {
  const samples = ["SFW", "NSFW", "NSFL"].map((truth) => ({
    truth,
    id: truth,
    reference: truth,
    candidate: truth,
    candidateSafe: truth === "SFW",
    referenceSafe: truth === "SFW",
  }));
  expect(() =>
    evaluateVerdicts(
      samples.map(({ truth }) => ({
        truth,
        id: truth,
        reference: truth,
        candidate: truth,
      })),
      1
    )
  ).toThrow("Missing safety decision");
  expect(evaluateVerdicts(samples, 1).passed).toBe(true);
  expect(evaluateVerdicts(samples).passed).toBe(false);
  expect(() => evaluateVerdicts([...samples, ...samples])).toThrow("repeated");
  expect(() => evaluateVerdicts([{ id: "abc" }])).toThrow("Invalid");
  expect(
    evaluateVerdicts(
      [
        ...samples,
        {
          truth: "NSFW",
          id: "extra",
          reference: "NSFL",
          candidate: "SFW",
          referenceSafe: false,
          candidateSafe: true,
        },
      ],
      1
    ).passed
  ).toBe(false);
});

test("an unsafe threshold crossing blocks promotion even when argmax stays fixed", () => {
  const result = evaluateVerdicts(
    [
      {
        id: "a",
        truth: "NSFL",
        reference: "SFW",
        candidate: "SFW",
        referenceSafe: false,
        candidateSafe: true,
      },
    ],
    1
  );
  expect(
    result.totals.find((item) => item.label === "NSFL")?.unsafeRegressions
  ).toBe(1);
});
