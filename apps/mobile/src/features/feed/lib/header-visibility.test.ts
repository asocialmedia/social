import { describe, expect, test } from "bun:test";

import {
  advanceOwnedHeader,
  advanceHomeHeader,
  homeHeaderPosition,
  reportFeedScroll,
  nextFeedMotion,
  advanceHeaderScroll,
  FEED_HIDE_AFTER,
  resetHeaderScroll,
  subscribeHeaderVisibility,
} from "./header-visibility";

describe("header visibility", () => {
  test("reveals after reversing deep in the feed and hides after the next reversal", () => {
    resetHeaderScroll();
    const seen: boolean[] = [];
    const unsubscribe = subscribeHeaderVisibility((value) => seen.push(value));
    reportFeedScroll(120);
    reportFeedScroll(4000);
    reportFeedScroll(3996);
    reportFeedScroll(3992);
    expect(seen).toEqual([true]);
    reportFeedScroll(3984);
    expect(seen).toEqual([true, false]);
    reportFeedScroll(3000);
    reportFeedScroll(3008);
    expect(seen).toEqual([true, false]);
    reportFeedScroll(3016);
    expect(seen).toEqual([true, false, true]);
    unsubscribe();
    resetHeaderScroll();
  });

  test("restoring a deep offset does not immediately hide controls", () => {
    resetHeaderScroll(4000);
    const seen: boolean[] = [];
    const unsubscribe = subscribeHeaderVisibility((value) => seen.push(value));
    reportFeedScroll(4000);
    reportFeedScroll(3990);
    expect(seen).toEqual([]);
    reportFeedScroll(4010);
    expect(seen).toEqual([true]);
    unsubscribe();
    resetHeaderScroll();
  });
  test("hides on scroll down, shows on scroll up or top", () => {
    const seen: boolean[] = [];
    const unsubscribe = subscribeHeaderVisibility((isHidden) => {
      seen.push(isHidden);
    });
    // Small drifts under the slip threshold never flip.
    reportFeedScroll(10);
    reportFeedScroll(12);
    // Past the threshold scrolling down: hide.
    reportFeedScroll(120);
    // More scrolling down: no repeat notification.
    reportFeedScroll(200);
    // Scrolling up: show.
    reportFeedScroll(150);
    // Hitting the top: stays shown, no repeat.
    reportFeedScroll(0);
    unsubscribe();
    reportFeedScroll(500);
    expect(seen).toEqual([true, false]);
    resetHeaderScroll();
  });

  // The bug this pins: each step below is under HIDE_SLIP, so comparing only
  // consecutive offsets never hid the header however far the feed travelled.
  test("accumulates many small downward steps into a hide", () => {
    const seen: boolean[] = [];
    const unsubscribe = subscribeHeaderVisibility((isHidden) => {
      seen.push(isHidden);
    });

    let offset = 0;
    // 4px steps, all below the 12px slip, walking past HIDE_AFTER.
    for (let step = 0; step < 60; step += 1) {
      offset += 4;
      reportFeedScroll(offset);
    }
    // Same again in reverse, to bring it back.
    for (let step = 0; step < 60; step += 1) {
      offset -= 4;
      reportFeedScroll(offset);
    }

    expect(seen).toEqual([true, false]);
    unsubscribe();
    resetHeaderScroll();
  });

  test("small jitter around the threshold does not flip the header", () => {
    const seen: boolean[] = [];
    const unsubscribe = subscribeHeaderVisibility((isHidden) => {
      seen.push(isHidden);
    });

    // Park short of HIDE_AFTER, where a few pixels of travel cannot hide, then
    // nudge by less than the slip each time.
    reportFeedScroll(80);
    reportFeedScroll(88);
    reportFeedScroll(82);
    reportFeedScroll(90);

    expect(seen).toEqual([]);
    unsubscribe();
    resetHeaderScroll();
  });

  test("a single jump past HIDE_AFTER still hides immediately", () => {
    const seen: boolean[] = [];
    const unsubscribe = subscribeHeaderVisibility((isHidden) => {
      seen.push(isHidden);
    });

    resetHeaderScroll();
    reportFeedScroll(150);

    expect(seen).toEqual([true]);
    unsubscribe();
    resetHeaderScroll();
  });
});

test("a late fling end cannot swallow a short reverse drag", () => {
  const state = { baseline: 4200, hidden: true };
  const drag = nextFeedMotion("momentum", "beginDrag");
  const motion = nextFeedMotion(drag, "endMomentum");
  expect(motion).toBe("drag");
  for (const y of [4196, 4190, 4185]) {
    if (motion === "drag") {
      advanceHeaderScroll(state, y, FEED_HIDE_AFTER);
    }
  }
  expect(state.hidden).toBe(false);
  expect(nextFeedMotion(motion, "endDrag")).toBe("idle");
  expect(nextFeedMotion("momentum", "endMomentum")).toBe("idle");
});

test("dense reversal stays revealed through hold corrections and the old fling end", () => {
  const state = { baseline: 0, hidden: false };
  let revealed = false;
  const changes: boolean[] = [];
  for (let sample = 0; sample <= 120; sample += 1) {
    let y = Math.min(360, sample * 15);
    if (sample > 45) {
      y = 315 + (sample % 2 ? 14 : -14);
    } else if (sample > 30) {
      y = 360 - (sample - 30) * 3;
    }
    const before = state.hidden;
    revealed = advanceOwnedHeader(state, y, 100, "drag", revealed);
    if (before !== state.hidden) {
      changes.push(state.hidden);
    }
  }
  expect(changes).toEqual([true, false]);
  advanceOwnedHeader(state, 650, 100, "momentum", revealed);
  advanceOwnedHeader(state, 750, 100, "idle", false);
  expect(state.hidden).toBe(false);
  advanceOwnedHeader(state, 800, 100, "drag", false);
  expect(state.hidden).toBe(true);
});

describe("Home composer and tabs", () => {
  test("a 754 dp partial landing cannot collapse the tabs above a visible editor", () => {
    let pinned = 754;
    const state = { baseline: 0, hidden: false };
    for (const y of [754, 543, 359, 370, 410, 477, 490]) {
      const { origin, travel } = homeHeaderPosition(y, pinned, 190);
      pinned = origin;
      advanceHomeHeader(state, travel, 190, "drag", false);
      expect(state.hidden).toBe(false);
    }
    expect(pinned).toBe(359);
    expect(homeHeaderPosition(490, pinned, 190).travel).toBe(131);
    const away = homeHeaderPosition(560, pinned, 190);
    expect(away.origin).toBe(0);
    advanceHomeHeader(state, away.travel, 190, "momentum", false);
    expect(state.hidden).toBe(true);
    advanceHomeHeader(state, 185, 190, "idle", false);
    expect(state.hidden).toBe(false);
  });

  test("reversals, tab reentry and coalesced events keep one origin", () => {
    for (const height of [56, 190, 315]) {
      for (const start of [0, 1, 88, 383, 754, 1260]) {
        let pinned = start;
        const state = { baseline: start, hidden: true };
        for (const y of [start, start / 2, start / 2 + 21, 1, 0, -4]) {
          const { origin, travel } = homeHeaderPosition(y, pinned, height);
          expect(origin).toBeLessThanOrEqual(pinned);
          expect(travel).toBeGreaterThanOrEqual(0);
          expect(travel + origin).toBe(Math.max(0, y));
          advanceHomeHeader(state, travel, height, "momentum", false);
          expect(state.hidden).toBe(false);
          pinned = origin;
        }
        expect(pinned).toBe(0);
      }
    }
  });
});
