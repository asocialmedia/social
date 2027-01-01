import { expect, test } from "bun:test";

import {
  revealDistance,
  openingDelay,
  homePullAction,
  postsAbove,
  homePreviewWindow,
} from "./home-pull";

test("a pull accepts the queued head and can only refresh after it is consumed", () => {
  expect(homePullAction(true, false, 18)).toBe("reveal");
  expect(homePullAction(true, false, 1)).toBe("reveal");
  expect(homePullAction(true, false, 0)).toBe("refresh");
});

test("a late arrival cannot overlap the active refresh or show on a hidden tab", () => {
  expect(homePullAction(true, true, 18)).toBe("refreshing");
  expect(homePullAction(false, true, 18)).toBe("inactive");
  expect(homePullAction(false, false, 18)).toBe("inactive");
});

test("a late older post does not advertise a jump to the same Latest row", () => {
  const fresh = { createdAt: "2026-12-31T15:05:00Z" };
  const older = { createdAt: "2026-12-31T14:00:00Z" };
  const posts = [fresh, older];
  expect(postsAbove(posts, "2026-12-31T15:00:00Z")).toEqual([fresh]);
  expect(postsAbove(posts, fresh.createdAt)).toEqual([]);
  expect(postsAbove(posts, undefined)).toBe(posts);
});

test("the pill and a drag share short batches without mounting duplicate rows", () => {
  for (const queue of [[], [1], [2, 1], [3, 2, 1]]) {
    expect(homePreviewWindow(queue)).toEqual({
      destination: undefined,
      neighbours: queue,
    });
  }
});

test("idle probes and partial reveals leave the next neighbour adjacent to the reader", () => {
  const queue = [4, 3, 2, 1];
  expect(homePreviewWindow(queue)).toEqual({
    destination: 4,
    neighbours: [2, 1],
  });
  expect(homePreviewWindow([5, ...queue])).toEqual({
    destination: 5,
    neighbours: [2, 1],
  });
  expect(homePreviewWindow([5, ...queue.slice(0, -1)])).toEqual({
    destination: 5,
    neighbours: [3, 2],
  });
  expect(queue).toEqual([4, 3, 2, 1]);
});

test("recent scoped previews paint early while old or invalid heads wait for live results", () => {
  const now = Date.parse("2027-01-01T18:00:00Z");
  expect(openingDelay("2027-01-01T17:59:00Z", now)).toBe(350);
  expect(openingDelay("2027-01-01T17:55:00Z", now)).toBe(2500);
  expect(openingDelay("2026-10-31T17:59:00Z", now)).toBe(2500);
  expect(openingDelay(undefined, now)).toBe(2500);
  expect(openingDelay("invalid", now)).toBe(2500);
});

test("peek and reverse leave the queue alone, longer pulls cross measured cards", () => {
  const heights = [250, 420, 180];
  expect(revealDistance(heights, 0)).toEqual({ count: 0, height: 0 });
  expect(revealDistance(heights, 32).count).toBe(0);
  expect(revealDistance(heights, 127)).toEqual({ count: 1, height: 250 });
  expect(revealDistance(heights, 336)).toEqual({ count: 2, height: 670 });
  expect(revealDistance(heights, 280).count).toBe(1);
  expect(revealDistance(heights, 1220)).toEqual({ count: 3, height: 850 });
  expect(revealDistance([220, 0, 320], 1400).count).toBe(1);
});
