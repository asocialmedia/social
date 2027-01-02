import { expect, test } from "bun:test";

import {
  revealDistance,
  remainingPillCount,
  pullLanding,
  pullGlideDuration,
  pullListOffset,
  withinPulledPost,
  canPlaceFeedHead,
  openingDelay,
  homePullAction,
  postsAbove,
  homePreviewWindow,
  previewCapacity,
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

test("a gentle release preserves the exact position within a tall card", () => {
  expect(pullLanding([900], 72, 0)).toBe(72);
  expect(pullLanding([900], 380, -550)).toBe(380);
  expect(pullLanding([900], 11, 4000)).toBe(0);
  expect(pullLanding([900], 12, 0)).toBe(12);
  expect(pullLanding([900], 55, 0)).toBe(55);
  expect(pullLanding([900], 880, 100)).toBe(880);
  expect(pullLanding([900], 1080, 0)).toBe(900);
});

test("Android flings match normal ScrollView travel across measured posts", () => {
  const heights = [240, 810, 190, 590];
  expect(pullLanding(heights, 120, 500)).toBeCloseTo(178.32, 2);
  expect(pullLanding(heights, 120, 1000)).toBeCloseTo(314.31, 2);
  expect(pullLanding(heights, 120, 3000)).toBeCloseTo(1428.92, 2);
  expect(pullLanding(heights, 120, 5000)).toBe(1830);
  expect(pullLanding(heights, 251, 0)).toBe(240);
  expect(pullLanding(heights, 251, 1000)).toBeCloseTo(445.31, 2);
  expect(pullLanding(heights, 365, 0)).toBe(365);
  expect(pullLanding([240, 0, 190], 120, 2300)).toBe(240);
  expect(pullLanding([240, 0, 190], 850, 2300)).toBe(240);
  expect(pullLanding([0, 400], 120, 3000)).toBe(0);
  for (const speed of [500, 1000, 3000, 5000]) {
    const distance = pullLanding(heights, 120, speed) - 120;
    const seconds = pullGlideDuration(distance, speed) / 1000;
    expect((distance / seconds) * (0.5 / 0.175)).toBeCloseTo(speed);
  }
});

test("only the measured rows exposed at rest are admitted", () => {
  const heights = [240, 810, 190];
  for (let travel = 12; travel < 1500; travel += 3) {
    const landing = pullLanding(heights, travel, 1600);
    const admitted = revealDistance(heights, landing, true);
    expect(landing).toBeLessThanOrEqual(admitted.height);
    expect(landing).toBeGreaterThanOrEqual(Math.min(1240, travel));
    expect(pullLanding(heights, landing, 0)).toBe(landing);
  }
});

test("a simultaneous native scroll contributes to the landing without a second return", () => {
  expect(pullListOffset(535, 132, 0)).toBe(403);
  expect(pullListOffset(535, 132, 1)).toBe(404);
  expect(pullListOffset(535, 132, 11)).toBe(414);
  expect(pullListOffset(535, 535, -5)).toBe(0);
  expect(pullListOffset(535, 535, 5)).toBe(5);
  for (const scroll of [0, 0.67, 1, 11, 35]) {
    for (const travel of [64, 132, 302, 535]) {
      expect(535 - pullListOffset(535, travel, scroll)).toBeCloseTo(
        travel - scroll
      );
    }
  }
});

test("the pill can jump directly within a partial post but not after scrolling into older rows", () => {
  expect(withinPulledPost(383, 383)).toBe(true);
  expect(withinPulledPost(383.33, 383)).toBe(true);
  expect(withinPulledPost(120, 383)).toBe(true);
  expect(withinPulledPost(0, 0)).toBe(false);
  expect(withinPulledPost(0, 383)).toBe(false);
  expect(withinPulledPost(400, 383)).toBe(false);
  expect(withinPulledPost(3800, 0)).toBe(false);
});

test("a nearby tap uses the prepared head and a distant tap leaves placement to the list", () => {
  expect(canPlaceFeedHead(342, 0, 806)).toBe(true);
  expect(canPlaceFeedHead(806, 0, 806)).toBe(true);
  expect(canPlaceFeedHead(807, 0, 806)).toBe(false);
  expect(canPlaceFeedHead(1100, 1100, 806)).toBe(true);
  expect(canPlaceFeedHead(0, 0, 806)).toBe(false);
  expect(canPlaceFeedHead(342, 0, 0)).toBe(false);
});

test("slow Android pulls never retreat more than tap slop at any row boundary", () => {
  const heights = [140, 438, 810];
  for (let y = 0; y <= 1388; y += 1) {
    const stop = pullLanding(heights, y, 0);
    expect(stop).toBeLessThanOrEqual(y);
    expect(y - stop).toBeLessThan(12);
  }
  expect(revealDistance(heights, 23).count).toBe(0);
  expect(revealDistance(heights, 23, true).count).toBe(1);
  expect(revealDistance(heights, 153, true).count).toBe(2);
});

test("short arrivals expand the measured window without duplicating the pill target", () => {
  expect(previewCapacity([860, 780], 900)).toBe(2);
  expect(previewCapacity([460, 380], 900)).toBe(4);
  expect(previewCapacity([120, 140, 190, 160], 900)).toBe(6);
  expect(previewCapacity([120, 140, 190, 160, 128, 172], 900)).toBe(6);
  const capacity = previewCapacity([128, 130], 900);
  expect(capacity).toBe(4);
  const batch = homePreviewWindow([6, 5, 4, 3, 2, 1], capacity);
  expect(batch).toEqual({ destination: 6, neighbours: [4, 3, 2, 1] });
  expect(pullLanding([128, 130, 128, 180], 412, 0)).toBe(412);
  expect(homePreviewWindow([5, 4, 3, 2, 1], capacity).neighbours).toEqual([
    5, 4, 3, 2, 1,
  ]);
});

test("the live pill reverses at the admission thresholds and Following tracks each source", () => {
  const neighbours = [
    { kind: "bluesky" },
    { kind: "asm" },
    { kind: "mastodon" },
  ];
  const heights = [100, 150, 200];
  const exposed = (distance: number) =>
    revealDistance(heights, distance, true).count;
  expect(
    [0, 11, 12, 111, 112, 262, 100, 0].map((distance) =>
      remainingPillCount(5, neighbours, exposed(distance))
    )
  ).toEqual([5, 5, 4, 4, 3, 2, 4, 5]);
  expect(remainingPillCount(1, neighbours, exposed(100), "native")).toBe(1);
  expect(remainingPillCount(1, neighbours, exposed(112), "native")).toBe(0);
  expect(remainingPillCount(2, neighbours, exposed(112), "external")).toBe(1);
  expect(remainingPillCount(2, neighbours, exposed(262), "external")).toBe(0);
});
