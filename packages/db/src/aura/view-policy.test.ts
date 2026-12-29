import { expect, test } from "bun:test";

import { fallbackViewDelta, viewDelta } from "./view-policy";

test("the Rust module loads and matches fallback at every claim boundary", () => {
  expect(viewDelta).not.toBe(fallbackViewDelta);
  for (const claim of [0, 1]) {
    for (const elapsed of [-1, 0, 86_399_999, 86_400_000]) {
      for (const verified of [0, 1]) {
        for (const age of [0, 172_799_999, 172_800_000]) {
          for (const qualified of [0, 1]) {
            const args = [claim, elapsed, verified, age, qualified] as const;
            expect(viewDelta(...args)).toBe(fallbackViewDelta(...args));
          }
        }
      }
    }
  }
});
