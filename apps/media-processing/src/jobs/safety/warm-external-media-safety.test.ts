import { describe, expect, test } from "bun:test";

import { warmupAdmissionLimit } from "./warm-external-media-safety";

describe("warmupAdmissionLimit", () => {
  test("stops background warmup when queue depth or age nears the feed-authority limit", () => {
    const now = 1_000_000;
    expect(warmupAdmissionLimit(120, undefined, now)).toBe(0);
    expect(warmupAdmissionLimit(450, now - 1000, now)).toBe(0);
    expect(warmupAdmissionLimit(10, now - 60_000, now)).toBe(0);
    expect(warmupAdmissionLimit(10, now - 120_000, now)).toBe(0);
  });

  test("caps warmup batch size while leaving queue headroom for live viewer requests", () => {
    const now = 1_000_000;
    expect(warmupAdmissionLimit(0, undefined, now)).toBe(40);
    expect(warmupAdmissionLimit(100, now - 5000, now)).toBe(20);
  });
});
