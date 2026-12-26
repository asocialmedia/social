import { expect, test } from "bun:test";

import { clefSafetyVerdict, parseClefResult } from "./clef";

test("missing or malformed safety answers never become a safe verdict", () => {
  expect(() =>
    parseClefResult({
      answers: {},
      model: "clef-flash",
      usage: { input_tokens: 5 },
    })
  ).toThrow();
  expect(() =>
    parseClefResult({
      answers: { explicit: { noul: 2, type: "noul" } },
      model: "clef-flash",
      usage: { input_tokens: 5 },
    })
  ).toThrow();
});
test("positive NSFW decisions only describe the explicit label", () => {
  const verdict = clefSafetyVerdict({
    evaluatedAt: new Date().toISOString(),
    policyVersion: "clef-flash-v2",
    probabilities: { explicit: 0.99 },
    tags: ["anime"],
  });
  expect(verdict.explicit).toBe(true);
  expect(verdict).not.toHaveProperty("moderated");
  expect(verdict).not.toHaveProperty("blocked");
});
