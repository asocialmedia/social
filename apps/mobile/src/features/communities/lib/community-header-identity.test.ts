import { describe, expect, test } from "bun:test";

import { advanceHeaderScroll } from "../../feed/lib/header-visibility";
import {
  COMMUNITY_HIDE_AFTER,
  communityHeaderFrame,
  communityHeaderProgress,
  communityToolbarState,
  lemmyHeaderMode,
} from "./community-header-identity";

describe("community header collapse math", () => {
  test("the native section bar stays visible after the banner scrolls away", () => {
    const height = 244;
    for (const offset of [0, 100, height, 800, 2400]) {
      const progress = communityHeaderProgress(offset, height);
      const frame = communityHeaderFrame(height, progress, 0);
      expect(height + frame.layerY).toBe(Math.max(0, height - offset));
      expect(frame.spacerHeight).toBe(height + 48);
    }
    const restored = communityHeaderFrame(
      height,
      communityHeaderProgress(0, height),
      0
    );
    expect(restored.layerY).toBeCloseTo(0);
  });
  test("switching layout preserves feed position even when an animation reverses midway", () => {
    for (const height of [228, 286]) {
      for (const progress of [0, 0.2, 0.5, 0.8, 1]) {
        const expanded = communityHeaderFrame(height, progress, 0);
        const compact = communityHeaderFrame(height, progress, 1);
        expect(expanded.spacerHeight + expanded.feedY).toBeCloseTo(
          compact.spacerHeight + compact.feedY
        );
        expect(compact.spacerHeight).toBe(48);
      }
      const settled = communityHeaderFrame(height, 1, 1);
      expect(settled.layerY + height).toBe(0);
      expect(settled.feedY).toBe(0);
    }
  });

  test("a partially scrolled feed always has one legible toolbar", () => {
    for (const offset of [0, 54, 120, 205, 208, 244, 312, 120, 0]) {
      const progress = communityHeaderProgress(offset, 244);
      const toolbar = communityToolbarState(progress);
      expect(toolbar.identity + toolbar.sort).toBe(1);
      expect(toolbar.sort).toBe(offset < 208 ? 1 : 0);
    }
  });

  test("scroll progress tracks the collapse distance and clamps at the endpoints", () => {
    expect(communityHeaderProgress(0, 200)).toBe(0);
    expect(communityHeaderProgress(100, 200)).toBe(0.5);
    expect(communityHeaderProgress(200, 200)).toBe(1);
    expect(communityHeaderProgress(-40, 200)).toBe(0);
    expect(communityHeaderProgress(400, 200)).toBe(1);
    // A zero or negative distance (header not measured yet) never divides by
    // zero: any positive scroll reads as fully collapsed.
    expect(communityHeaderProgress(0, 0)).toBe(0);
    expect(communityHeaderProgress(10, 0)).toBe(1);
    expect(communityHeaderProgress(10, -50)).toBe(1);
  });
});

test("short community feeds hide both bars on a deliberate scroll and reveal on reversal", () => {
  const state = { baseline: 0, hidden: false };
  for (const offset of [3, 8, 12, 18]) {
    advanceHeaderScroll(state, offset, COMMUNITY_HIDE_AFTER);
  }
  expect(state.hidden).toBe(false);
  advanceHeaderScroll(state, 28, COMMUNITY_HIDE_AFTER);
  expect(state.hidden).toBe(true);
  advanceHeaderScroll(state, 24, COMMUNITY_HIDE_AFTER);
  expect(state.hidden).toBe(true);
  advanceHeaderScroll(state, 12, COMMUNITY_HIDE_AFTER);
  expect(state.hidden).toBe(false);
  advanceHeaderScroll(state, 0, COMMUNITY_HIDE_AFTER);
  expect(state.baseline).toBe(0);
});

test("Lemmy pins the identity after layout and restores sorting on a deliberate reversal", () => {
  const state = { baseline: 0, hidden: false };
  const scroll = (offset: number) => {
    advanceHeaderScroll(state, offset, COMMUNITY_HIDE_AFTER);
    return lemmyHeaderMode(248, offset, state.hidden);
  };
  expect(lemmyHeaderMode(0, 300, true)).toBe("expanded");
  expect(scroll(199)).toBe("expanded");
  expect(scroll(200)).toBe("identity");
  expect(scroll(500)).toBe("identity");
  expect(scroll(495)).toBe("identity");
  expect(scroll(470)).toBe("sorts");
  expect(scroll(0)).toBe("expanded");
});
