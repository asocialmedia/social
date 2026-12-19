import { test, expect } from "bun:test";

import {
  frameCauses,
  frameStats,
  frameTail,
  runHomeCheck,
} from "./home-scroll-check";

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

test("frame causes use the process summary and preserve missing counters", () => {
  expect(
    frameCauses(
      "Number Slow issue draw commands: 26\nNumber Slow UI thread: 0\nNumber Slow issue draw commands: 9"
    )
  ).toEqual({ slowDraw: 26, slowUi: 0, slowUploads: undefined });
});

test("tail metrics exclude GPU percentiles and distinguish missing counters from zero", () => {
  expect(
    frameTail(
      "99th gpu percentile: 42ms\n99th percentile: 81ms\nNumber Missed Vsync: 0"
    )
  ).toEqual({ p99: 81, missedVsync: 0 });
  expect(frameTail("99th gpu percentile: 42ms")).toEqual({
    p99: undefined,
    missedVsync: undefined,
  });
});
