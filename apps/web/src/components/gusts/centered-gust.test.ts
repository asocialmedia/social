import { expect, test } from "bun:test";

import { centeredGust } from "./centered-gust";

function stream(top: number, size: number, height = 760.46875) {
  return Array.from({ length: size }, (_, index) => ({
    getBoundingClientRect: () => ({
      top: top + index * height,
      bottom: top + (index + 1) * height,
    }),
  }));
}

test("fractional desktop snaps select the visible clip in either direction", () => {
  const viewport = { top: 12, bottom: 788 };
  for (const index of [0, 1, 4, 3, 2, 1, 0]) {
    const slots = stream(12 - Math.round(760.46875 * index), 10);
    expect(centeredGust(viewport, slots)).toBe(index);
  }
});

test("pending slots stop playback and retain the index when content arrives", () => {
  const viewport = { top: 0, bottom: 800 };
  expect(centeredGust(viewport, stream(-1600, 3, 800))).toBe(2);
  expect(centeredGust(viewport, stream(-1600, 23, 800))).toBe(2);
  expect(centeredGust(viewport, stream(-400, 4, 800))).toBe(1);
  expect(centeredGust(viewport, stream(-399, 4, 800))).toBe(0);
});

test("inactive or unmounted streams cannot change playback", () => {
  expect(centeredGust({ top: 10, bottom: 10 }, stream(0, 3))).toBeUndefined();
  expect(centeredGust({ top: 0, bottom: 600 }, [])).toBeUndefined();
  expect(centeredGust({ top: 0, bottom: 600 }, stream(700, 2))).toBeUndefined();
});

test("a deep swipe needs logarithmic layout reads", () => {
  let reads = 0;
  const slots = stream(-800 * 832, 1024, 800).map((slot) => ({
    getBoundingClientRect() {
      reads += 1;
      return slot.getBoundingClientRect();
    },
  }));
  expect(centeredGust({ top: 0, bottom: 800 }, slots)).toBe(832);
  expect(reads).toBeLessThanOrEqual(11);
});
