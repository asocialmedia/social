import { expect, test } from "bun:test";

import { feedReturnDuration, feedReturnEasing } from "./feed-return";

test("returns scale with screen distance independently of display size", () => {
  expect(feedReturnDuration(800, 800)).toBe(feedReturnDuration(1100, 1100));
  expect(feedReturnDuration(800, 800)).toBeLessThan(400);
  for (const screens of [10, 30, 60]) {
    expect(feedReturnDuration(800 * screens, 800)).toBe(0);
  }
  expect(feedReturnDuration(0, 800)).toBe(0);
  expect(feedReturnDuration(800, 0)).toBe(0);
});

test("local returns glide without a jump, reversal or hard stop", () => {
  for (const hz of [60, 120]) {
    for (const screens of [0.25, 0.5, 1]) {
      const frames = Math.ceil(
        (feedReturnDuration(screens * 800, 800) * hz) / 1000
      );
      const offsets = Array.from(
        { length: frames + 1 },
        (_, i) => screens * (1 - feedReturnEasing(i / frames))
      );
      expect(offsets[0]).toBe(screens);
      expect(offsets.at(-1)).toBe(0);
      const steps = offsets.slice(1).map((y, i) => offsets[i] - y);
      expect(Math.min(...steps)).toBeGreaterThan(0);
      expect(Math.max(...steps)).toBeLessThan(16 / hz);
      expect(steps[0]).toBeLessThan(steps[1]);
      expect(steps.at(-1) ?? 0).toBeLessThan(steps.at(-2) ?? 0);
    }
  }
});
