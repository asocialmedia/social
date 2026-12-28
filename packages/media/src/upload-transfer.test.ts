import { expect, test } from "bun:test";

import {
  transferParts,
  uploadStatusDelay,
  videoTransferPlan,
  withVideoEncoder,
} from "./upload-transfer";

test("keeps efficient, short and unmeasurable inputs and scales portrait videos without stretching", () => {
  expect(videoTransferPlan(10 * 1024 ** 2, 5, 1280, 720)).toBeNull();
  expect(videoTransferPlan(64 * 1024 ** 2, 300, 1920, 1080)).toBeNull();
  expect(videoTransferPlan(1024 ** 3, 0, 1920, 1080)).toBeNull();
  expect(videoTransferPlan(1024 ** 3, 510, 2160, 3840)).toEqual({
    height: 1920,
    width: 1080,
    bitrate: 5_000_000,
  });
  expect(videoTransferPlan(1024 ** 3, 510, 3840, 2160)).toEqual({
    height: 1080,
    width: 1920,
    bitrate: 5_000_000,
  });
});

test("drains every part once across changing bandwidth and retries", async () => {
  await Promise.all(
    Array.from({ length: 128 }, async (_, trial) => {
      const seen = new Set<number>();
      let active = 0;
      let clock = 0;
      let peak = 0;
      await transferParts(
        64,
        async (index, reduce) => {
          expect(seen.has(index)).toBe(false);
          seen.add(index);
          active += 1;
          peak = Math.max(peak, active);
          if ((trial + index) % 11 === 7) {
            reduce();
          }
          await Promise.resolve();
          clock += index % 13 === 12 ? 25_000 : 50;
          active -= 1;
        },
        () => clock
      );
      expect(peak).toBeLessThanOrEqual(3);
      expect([...seen]).toEqual(Array.from({ length: 64 }, (_part, i) => i));
    })
  );
});

test("a slow connection drops to one worker and recovers to three", async () => {
  let active = 0;
  let clock = 0;
  const samples: number[] = [];
  await transferParts(
    32,
    async (index) => {
      active += 1;
      samples.push(active);
      await Promise.resolve();
      clock += index < 10 ? 25_000 : 100;
      active -= 1;
    },
    () => clock
  );
  expect(samples.slice(2, 10)).toEqual(Array.from({ length: 8 }, () => 1));
  expect(Math.max(...samples.slice(14))).toBe(3);
});

test("a failed transfer stops scheduling further parts", async () => {
  const started: number[] = [];
  await expect(
    transferParts(64, async (index) => {
      started.push(index);
      if (!index) {
        throw new Error("cancelled");
      }
      await Bun.sleep(5);
    })
  ).rejects.toThrow("cancelled");
  await Bun.sleep(10);
  expect(started).toEqual([0, 1]);
});

test("multiple drafts share one encoder and recover after codec errors", async () => {
  let active = 0;
  let peak = 0;
  const results = await Promise.allSettled(
    Array.from({ length: 24 }, (_, i) =>
      withVideoEncoder(async () => {
        active += 1;
        peak = Math.max(active, peak);
        await Promise.resolve();
        active -= 1;
        if (i % 3 === 0) {
          throw new Error("unsupported");
        }
        return i;
      })
    )
  );
  expect(peak).toBe(1);
  expect(
    results.filter((result) => result.status === "fulfilled")
  ).toHaveLength(16);
});

const schedule = (steadyMs: number) =>
  Array.from({ length: 5 }, (_, index) => uploadStatusDelay(index, steadyMs));

test("checks short uploads early and bounds subsequent polling", () => {
  expect(schedule(1500)).toEqual([500, 750, 1500, 1500, 1500]);
  expect(schedule(5000)).toEqual([500, 750, 5000, 5000, 5000]);
  expect(schedule(100)).toEqual([100, 100, 100, 100, 100]);
});
