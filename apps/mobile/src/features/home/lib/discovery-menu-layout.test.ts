import { expect, test } from "bun:test";

import { discoveryMenuLayout } from "./discovery-menu-layout";

test.each([
  { x: 76, y: 95, width: 66, height: 18 },
  { x: 62.5, y: 47.25, width: 85.25, height: 28 },
])("the open header preserves the label and chevron position", (anchor) => {
  const menu = discoveryMenuLayout(anchor, 390);
  expect(menu.left + 12 + 16 + 12).toBe(anchor.x);
  expect(menu.left + menu.width - 12).toBe(anchor.x + anchor.width);
  expect(menu.top + 1 + menu.headerHeight / 2).toBe(
    anchor.y + anchor.height / 2
  );
  expect(menu.rowHeight).toBeGreaterThanOrEqual(44);
});

test("menu leaves room for the outer border on narrow screens", () => {
  for (const x of [4, 244]) {
    const menu = discoveryMenuLayout({ x, y: 86, width: 72, height: 18 }, 320);
    expect(menu.left).toBeGreaterThanOrEqual(6);
    expect(menu.left + menu.width).toBeLessThanOrEqual(314);
  }
});
