import { describe, expect, test } from "bun:test";

import { alignToast, toastFrame, toastTransform } from "./layout";

describe("native toast layout", () => {
  test("the Posted surface overlaps the 48 point pill without moving its anchor", () => {
    expect(toastFrame(1, 51, 48)).toEqual({
      bodyHeight: 61,
      bodyInset: 38,
      height: 99,
    });
    expect(toastFrame(0, 51, 48)).toEqual({
      bodyHeight: 0,
      bodyInset: 48,
      height: 48,
    });
  });

  test("both edges stay joined throughout expansion, even with wrapped text", () => {
    for (const measured of [50.8, 72.4, 128, 220]) {
      for (const progress of [0, 0.1, 0.25, 0.75, 1]) {
        const frame = toastFrame(progress, measured, 48);
        expect(frame.bodyInset + frame.bodyHeight).toBeCloseTo(frame.height);
        expect(frame.height).toBe(48 + Math.ceil(measured) * progress);
        expect(frame.bodyInset).toBeGreaterThanOrEqual(38);
      }
    }
  });

  test("the same flex alignment anchors the title and stack on either edge", () => {
    expect(alignToast("left")).toBe("flex-start");
    expect(alignToast("right")).toBe("flex-end");
    expect(alignToast("center")).toBe("center");
  });

  test("entry and swipe share a transform and settle at the actual inset", () => {
    for (const top of [true, false]) {
      expect(toastTransform(0, 0, top)).toEqual([
        { translateY: top ? -8 : 8 },
        { scale: 0.98 },
      ]);
      expect(toastTransform(1, 0, top)).toEqual([
        { translateY: 0 },
        { scale: 1 },
      ]);
      expect(toastTransform(0.5, 12, top)).toEqual([
        { translateY: top ? 8 : 16 },
        { scale: 0.99 },
      ]);
    }
  });
});
