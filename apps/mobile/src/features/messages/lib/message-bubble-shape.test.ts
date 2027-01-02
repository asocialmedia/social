import { expect, test } from "bun:test";

import {
  bubbleTextWidth,
  BUBBLE_PADDING_X,
  CHECK_GAP,
  CHECK_WIDTH,
} from "./message-bubble-shape";

test("the initial text measure reserves both checks before a line wrap", () => {
  expect(bubbleTextWidth(304, true, true)).toBe(246);
  expect(bubbleTextWidth(304, true, false)).toBe(276);
  expect(bubbleTextWidth(304, false, false)).toBe(274);
  expect(CHECK_WIDTH).toBeGreaterThanOrEqual(18 + 2 * 3);
  for (const viewport of [320, 360, 390, 412, 440]) {
    const width = Math.round((viewport - 32) * 0.85);
    const text = bubbleTextWidth(width, true, true);
    expect(text + CHECK_WIDTH + CHECK_GAP + 2 * BUBBLE_PADDING_X).toBe(width);
    expect(bubbleTextWidth(width, true, false)).toBeGreaterThan(text);
  }
});
