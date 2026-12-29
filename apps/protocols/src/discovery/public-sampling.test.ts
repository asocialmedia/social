import { expect, test } from "bun:test";

import {
  crossNetworkSubjects,
  PublicSampling,
  scheduledTags,
} from "./public-sampling";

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

test("cross-network selection follows new corroboration without adding a request or forwarding a publisher-only tag", () => {
  const topic = crypto.randomUUID().replaceAll("-", "");
  const plan = crossNetworkSubjects(
    ["local"],
    [topic, "other", "new"],
    ["unseen", topic],
    12,
    2
  );
  expect(plan.tags[0]).toBe(topic);
  expect(plan.tags.length).toBeLessThanOrEqual(3);
  expect(plan.tags).not.toContain("unseen");
  expect(crossNetworkSubjects([], [], [topic], 12, 2).tags).toEqual([]);
});
