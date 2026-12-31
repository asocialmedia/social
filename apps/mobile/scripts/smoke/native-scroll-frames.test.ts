import { expect, test } from "bun:test";

import { parseFrameStats } from "./native-scroll-frames";

const sample = [
  "Total frames rendered: 376",
  "Janky frames: 98 (26.06%)",
  "Janky frames (legacy): 344 (91.49%)",
  "50th percentile: 32ms",
  "95th percentile: 97ms",
  "99th percentile: 450ms",
].join("\r\n");

test("reports current frame stats separately from the legacy counter", () => {
  expect(parseFrameStats(sample)).toEqual({
    frames: 376,
    janky: 98,
    percent: 26.06,
    p50Ms: 32,
    p95Ms: 97,
    p99Ms: 450,
  });
});

test("missing, empty and ambiguous windows cannot pass as smooth frames", () => {
  for (const output of [
    "",
    sample.replace("376", "0"),
    sample.replace("376", "4"),
    `${sample}\n${sample}`,
  ]) {
    expect(() => parseFrameStats(output)).toThrow();
  }
});
