import { expect, mock, spyOn, test } from "bun:test";

import {
  guardAdaptiveRamp,
  segmentBudgetMs,
  retryAdaptiveSegment,
  watchAdaptiveStall,
  watchProgressiveStall,
} from "./hls-playback";

const player = () =>
  Object.assign(new EventTarget(), {
    ended: false,
    paused: false,
    readyState: 1,
  }) as HTMLVideoElement;

test("only a still-stalled viewer upgrades after the availability response", async () => {
  const initial = Object.getOwnPropertyDescriptor(globalThis, "location");
  Object.defineProperty(globalThis, "location", {
    configurable: true,
    value: new URL("https://example.test/"),
  });
  const fetcher = spyOn(globalThis, "fetch").mockImplementation(() =>
    Promise.resolve(Response.json({ hls: true, progressive: true }))
  );
  const stalled = player();
  const paused = player();
  const healthy = player();
  const closed = player();
  const upgrade = mock();
  const stops = [stalled, paused, healthy, closed].map((video) =>
    watchProgressiveStall(video, "/api/media/id/v/mp4-h264?d=4", upgrade)
  );
  try {
    Object.defineProperty(paused, "paused", { value: true });
    paused.dispatchEvent(new Event("pause"));
    Object.defineProperty(healthy, "readyState", { value: 4 });
    healthy.dispatchEvent(new Event("playing"));
    stops[3]?.();
    stalled.dispatchEvent(new Event("waiting"));
    stalled.dispatchEvent(new Event("stalled"));
    await Bun.sleep(3200);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(String(fetcher.mock.calls[0]?.[0])).toBe(
      "https://example.test/api/media/id/v/mp4-h264?d=4&availability=1"
    );
    expect(upgrade).toHaveBeenCalledTimes(1);
    expect(upgrade).toHaveBeenCalledWith("hls");
  } finally {
    for (const stop of stops) {
      stop();
    }
    fetcher.mockRestore();
    if (initial) {
      Object.defineProperty(globalThis, "location", initial);
    } else {
      Reflect.deleteProperty(globalThis, "location");
    }
  }
}, 8000);

test("silent HLS starvation falls back once at the stalled position, ignoring playback, pauses and seeks", async () => {
  const videos = Array.from({ length: 5 }, () =>
    Object.assign(player(), { currentTime: 7.957, seeking: false })
  );
  const recovered: number[] = [];
  const cleanups = videos.map((video, i) =>
    watchAdaptiveStall(video, () => recovered.push(i), 30)
  );
  try {
    for (const video of videos) {
      video.dispatchEvent(new Event("waiting"));
    }
    videos[1]?.dispatchEvent(new Event("playing"));
    videos[2]?.dispatchEvent(new Event("pause"));
    videos[3]?.dispatchEvent(new Event("seeking"));
    cleanups[4]?.();
    await Bun.sleep(70);
    videos[0]?.dispatchEvent(new Event("waiting"));
    await Bun.sleep(50);
    expect(recovered).toEqual([0]);
  } finally {
    for (const stop of cleanups) {
      stop();
    }
  }
});

test("retry one low fragment at the stalled position before abandoning adaptive playback", async () => {
  const video = Object.assign(player(), { currentTime: 4.1, seeking: false });
  const hls = {
    levels: [{}, {}],
    loadLevel: 0,
    stopLoad: mock(),
    startLoad: mock(),
  };
  let end = 6;
  const buffer = { length: 1, start: () => 4, end: () => end };
  guardAdaptiveRamp(hls, { currentTime: 4.1, buffered: buffer }, 2);
  expect(hls.loadLevel).toBe(0);
  end = 10;
  guardAdaptiveRamp(hls, { currentTime: 4.1, buffered: buffer }, 2);
  expect(hls.loadLevel).toBe(-1);
  const fallback = mock();
  const stop = watchAdaptiveStall(video, fallback, 15, () =>
    retryAdaptiveSegment(hls, video.currentTime)
  );
  try {
    await Bun.sleep(70);
    expect(hls.startLoad).toHaveBeenCalledWith(4.1, true);
    expect(hls.stopLoad).toHaveBeenCalledTimes(1);
    expect(hls.loadLevel).toBe(0);
    expect(fallback).toHaveBeenCalledTimes(1);
  } finally {
    stop();
  }
});

test("a growing contiguous buffer delays the stall deadline without counting a gap", async () => {
  let end = 0;
  const video = Object.assign(player(), {
    currentTime: 0,
    seeking: false,
    buffered: { length: 1, start: () => 0, end: () => end },
  });
  const recover = mock();
  const stop = watchAdaptiveStall(video, recover, 50);
  try {
    end = 2;
    await Bun.sleep(65);
    expect(recover).not.toHaveBeenCalled();
    video.dispatchEvent(new Event("playing"));
    const hls = { loadLevel: 0 };
    guardAdaptiveRamp(
      hls,
      {
        currentTime: 0,
        buffered: { length: 1, start: () => 3, end: () => 11 },
      },
      2
    );
    expect(hls.loadLevel).toBe(0);
  } finally {
    stop();
  }
});

test("advancing frames protect a frozen clock and recovery is per stall", async () => {
  let frames = 0;
  const video = Object.assign(player(), {
    currentTime: 0,
    seeking: false,
    getVideoPlaybackQuality: () => ({
      totalVideoFrames: frames,
      droppedVideoFrames: 0,
    }),
  });
  const fallback = mock();
  const retry = mock(() => true);
  const stop = watchAdaptiveStall(video, fallback, 60, retry);
  try {
    frames = 20;
    await Bun.sleep(75);
    expect(retry).not.toHaveBeenCalled();
    await Bun.sleep(60);
    expect(retry).toHaveBeenCalledTimes(1);
    video.dispatchEvent(new Event("playing"));
    video.dispatchEvent(new Event("waiting"));
    await Bun.sleep(75);
    expect(retry).toHaveBeenCalledTimes(2);
    expect(fallback).not.toHaveBeenCalled();
  } finally {
    stop();
  }
});

test("a slow upgrade leaves time to fetch a smaller segment", () => {
  expect(segmentBudgetMs(2, 14)).toBe(6000);
  expect(segmentBudgetMs(2, 8)).toBe(4000);
  expect(segmentBudgetMs(2, 0)).toBe(2500);
});
