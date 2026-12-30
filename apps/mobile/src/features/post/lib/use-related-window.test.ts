import { expect, test } from "bun:test";

import { relatedWindow } from "./use-related-window";

test("detail mounts only a few cards from a large mixed page", () => {
  const initial = relatedWindow(72);
  expect(initial).toEqual({ visible: 3, buffered: true, next: 6 });
  expect(relatedWindow(72, initial.next).visible).toBe(6);
});

test("the last batch is reachable even when the server has no next page", () => {
  const partial = relatedWindow(7, 6);
  expect(partial.buffered).toBe(true);
  const last = relatedWindow(7, partial.next);
  expect(last).toEqual({ visible: 7, buffered: false, next: 10 });
  expect(relatedWindow(50, last.next).visible).toBe(10);
  expect(relatedWindow(0).buffered).toBe(false);
});
