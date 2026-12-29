import { expect, mock, spyOn, test } from "bun:test";

import {
  guardAdaptiveRamp,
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
    autoLevelEnabled: true,
    nextAutoLevel: 1,
    stopLoad: mock(),
    startLoad: mock(),
  };
  guardAdaptiveRamp(hls, 6, 4.1, 2);
  expect(hls.nextAutoLevel).toBe(0);
  hls.nextAutoLevel = 1;
  guardAdaptiveRamp(hls, 10, 4.1, 2);
  expect(hls.nextAutoLevel).toBe(1);
  const fallback = mock();
  const stop = watchAdaptiveStall(video, fallback, 15, () =>
    retryAdaptiveSegment(hls, video.currentTime)
  );
  try {
    await Bun.sleep(70);
    expect(hls.startLoad).toHaveBeenCalledWith(4.1, true);
    expect(hls.stopLoad).toHaveBeenCalledTimes(1);
    expect(hls.nextAutoLevel).toBe(0);
    expect(fallback).toHaveBeenCalledTimes(1);
  } finally {
    stop();
  }
});
