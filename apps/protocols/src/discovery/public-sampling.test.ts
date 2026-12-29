import { expect, test } from "bun:test";

import { OriginSampling } from "./origin-sampling";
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

test("an origin retries unsupported local timelines and learns only from productive public pages", () => {
  const sampler = new OriginSampling();
  const plan = {
    tags: ["rotating", "local", "open"],
    focus: ["quiet", "emerging", "rotating"],
  };
  sampler.timelineResponse(422, 10);
  expect(sampler.canReadTimeline(100)).toBe(false);
  expect(sampler.canReadTimeline(3_600_010)).toBe(true);
  sampler.record("quiet", 0, 0);
  sampler.record("emerging", 4, 0);
  expect(sampler.choose(plan, 4000)).toEqual(plan.tags);
  expect(sampler.choose(plan, 180_000)).toEqual([
    "rotating",
    "emerging",
    "open",
  ]);
  expect(sampler.choose(plan, 2_000_000)).toEqual(plan.tags);
  expect(new OriginSampling().choose(plan, 180_000)).toEqual(plan.tags);
});

test("depth follows productive full pages per origin and expires back to public evidence", () => {
  const sampler = new OriginSampling();
  const term = crypto.randomUUID().replaceAll("-", "");
  expect(sampler.deeperPage(term, false, 0)).toBe(false);
  expect(sampler.deeperPage(term, true, 0)).toBe(true);
  sampler.record(term, 3, 1, 20);
  expect(sampler.deeperPage(term, false, 2)).toBe(true);
  expect(new OriginSampling().deeperPage(term, false, 2)).toBe(false);
  sampler.record(term, 3, 3, 4);
  expect(sampler.deeperPage(term, true, 4)).toBe(false);
  sampler.record(term, 0, 5, 40);
  expect(sampler.deeperPage(term, true, 6)).toBe(false);
  expect(sampler.deeperPage(term, true, 1_800_005)).toBe(true);
});
