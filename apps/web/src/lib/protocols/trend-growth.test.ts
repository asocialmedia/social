import { expect, test } from "bun:test";

import { growthWindow, growthBoost } from "./trend-growth";

test("measured growth discounts popularity, isolated reactions, age and slow changes", () => {
  const normal = growthBoost(20, 60, 300, 0);
  expect(normal).toBeGreaterThan(0);
  expect(normal).toBeLessThan(1.5);
  expect(growthBoost(20, 60, 300, 600)).toBeCloseTo(normal / 2);
  expect(growthBoost(2000, 2040, 300, 0)).toBeLessThan(normal);
  expect(growthBoost(20, 21, 300, 0)).toBeLessThan(normal);
  expect(growthBoost(20, 60, 900, 0)).toBeLessThan(normal);
  expect(growthBoost(20, 60, 45, 0)).toBe(0);
  expect(growthBoost(20, 60, 300, 1800)).toBe(0);
  expect(growthBoost(20, 60, 300, -5)).toBe(0);
  expect(growthBoost(20, 20, 300, 0)).toBe(0);
  expect(growthBoost(20, 15, 300, 0)).toBe(0);
  expect(growthBoost(Number.NaN, 15, 300, 0)).toBe(0);
});

test("a deep primary batch cannot monopolize the growth observation window", () => {
  const posts = [
    ...Array.from({ length: 70 }, () => ({ source: "first" })),
    { source: "second" },
  ];
  const results = growthWindow(posts, 32);
  expect(results).toHaveLength(32);
  expect(results[1]?.source).toBe("second");
  expect(growthWindow([], 32)).toEqual([]);
});
