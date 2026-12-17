import { expect, test } from "bun:test";

import { gustRailLayout } from "./rail-layout";

test("short reels keep the action rail between header and dock", () => {
  for (const height of [480, 600, 680, 900]) {
    const rail = gustRailLayout(height, 24, 24, 62);
    expect(
      height - 24 - 62 - rail.bottom - rail.maxHeight
    ).toBeGreaterThanOrEqual(96);
    expect(rail.bottom).toBeGreaterThanOrEqual(56);
    expect(rail.gap).toBeGreaterThanOrEqual(0);
  }
  expect(gustRailLayout(680, 24, 24, 62).gap).toBeLessThan(16);
  expect(gustRailLayout(900, 24, 24, 62).gap).toBe(16);
});
