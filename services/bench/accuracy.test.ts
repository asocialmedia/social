import { test, expect } from "bun:test";

import { evaluateVerdicts } from "./accuracy";

test("candidate gates reject incomplete, repeated and unsafe results", () => {
  const samples = ["SFW", "NSFW", "NSFL"].map((truth) => ({
    truth,
    id: truth,
    reference: truth,
    candidate: truth,
  }));
  expect(evaluateVerdicts(samples, 1).passed).toBe(true);
  expect(evaluateVerdicts(samples).passed).toBe(false);
  expect(() => evaluateVerdicts([...samples, ...samples])).toThrow("repeated");
  expect(() => evaluateVerdicts([{ id: "abc" }])).toThrow("Invalid");
  expect(
    evaluateVerdicts(
      [
        ...samples,
        { truth: "NSFW", id: "extra", reference: "NSFL", candidate: "SFW" },
      ],
      1
    ).passed
  ).toBe(false);
});
