import { expect, test } from "bun:test";

import {
  sidebarSwipeProgress,
  shouldCommitSidebarSwipe,
} from "@asm/ui/lib/sidebar-swipe";

import { sidebarRevealLayout } from "./sidebar-reveal";

test("both edges of the scaled page meet their drawer without a gap", () => {
  for (const width of [320, 390, 412, 768, 1024]) {
    const left = sidebarRevealLayout(width, "left");
    const right = sidebarRevealLayout(width, "right");
    const inset = (width * (1 - left.scale)) / 2;
    expect(left.translateX + inset).toBeCloseTo(left.drawerWidth);
    expect(width + right.translateX - inset).toBeCloseTo(
      width - right.drawerWidth
    );
    expect(left.drawerWidth).toBe(right.drawerWidth);
    expect(left.drawerWidth).toBeLessThanOrEqual(352);
    expect(width - left.drawerWidth).toBeGreaterThanOrEqual(76);
  }
});

test("short pulls spring back, deliberate flicks commit, and reversing cancels the swipe", () => {
  expect(shouldCommitSidebarSwipe(18, 1800, 305)).toBe(false);
  expect(shouldCommitSidebarSwipe(40, 620, 305)).toBe(true);
  expect(shouldCommitSidebarSwipe(40, 100, 305)).toBe(false);
  expect(shouldCommitSidebarSwipe(85, 0, 305)).toBe(true);
  expect(shouldCommitSidebarSwipe(85, -620, 305)).toBe(false);
  expect(sidebarSwipeProgress(true, 450, 305)).toBe(0);
  expect(sidebarSwipeProgress(false, 450, 305)).toBe(1);
});
