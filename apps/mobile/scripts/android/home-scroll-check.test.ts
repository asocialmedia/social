import { test, expect } from "bun:test";

import { frameStats, runHomeCheck } from "./home-scroll-check";

test("rejects missing process, idle capture and a missing serial", () => {
  expect(() => frameStats("No process found")).toThrow();
  expect(() => frameStats("Total frames rendered: 0")).toThrow();
  expect(() => runHomeCheck("")).toThrow();
});
test("reports frame percent without confusing the legacy count", () => {
  expect(
    frameStats(
      "Total frames rendered: 311\nJanky frames: 53 (17.04%)\nJanky frames (legacy): 11\n95th percentile: 24ms"
    )
  ).toEqual({ total: 311, janky: 53, percent: 17, p95: 24 });
});
