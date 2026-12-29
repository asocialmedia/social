import { expect, test } from "bun:test";

import { measureTopicSupply, PublicTopicIndex } from "./semantic-index";

test("require support from distinct authors and discard hashtag stuffing", () => {
  const index = new PublicTopicIndex();
  for (let i = 0; i < 10; i += 1) {
    index.add("spam", ["seed", "coupon"]);
  }
  for (let i = 0; i < 3; i += 1) {
    index.add(String(i), ["seed", "related"]);
    index.add(String(i), [
      "seed",
      "coupon",
      "aaaa",
      "bbbb",
      "cccc",
      "dddd",
      "eeee",
      "ffff",
      "gggg",
    ]);
  }
  expect(index.neighbors(["seed"])).toEqual(["related"]);
});

test("an unseen interest can form, decay and disappear with its public evidence", () => {
  const seed = crypto.randomUUID();
  const rows = Array.from({ length: 60 }, (_, i) => ({
    author: String(i),
    topics: [seed, "neighbor", `group${i % 24}`],
    at: 100,
    ready: i < 3,
  }));
  const { index, samples } = measureTopicSupply(rows, 120);
  expect(samples).toHaveLength(20);
  expect(samples[0]?.authors).toBe(60);
  expect(samples[0]?.ready).toBe(3);
  expect(JSON.stringify(samples)).not.toContain(seed);
  expect(index.neighbors([seed])).toContain("neighbor");
  expect(measureTopicSupply(rows.slice(1), 120).index.links()).toEqual([]);
});
