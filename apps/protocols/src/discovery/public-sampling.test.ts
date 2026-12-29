import { expect, test } from "bun:test";

import { PublicSampling, scheduledTags } from "./public-sampling";

test("public selection rotates an unfamiliar tag, requires independent support and forgets old cohorts", () => {
  const sample = new PublicSampling();
  const topic = `topic${Date.now()}`;
  for (let i = 0; i < 100; i += 1) {
    sample.observe("same", "#spam", [], i);
  }
  for (let i = 0; i < 4; i += 1) {
    sample.observe(String(i), `#${topic}`, ["../invalid"], i);
  }
  expect(sample.subjects(99)).toEqual([topic]);
  expect(sample.subjects(600_001)).toEqual([]);
  expect(scheduledTags(["local"], ["a", "b", "c", "d"], 0, 1)).toEqual([
    "local",
    "c",
    "d",
  ]);
  expect(scheduledTags(["../bad"], [], 0, 1)).toEqual([]);
});
