import { describe, expect, test } from "bun:test";

import { createPlaybackClock } from "@/features/gusts/lib/playback-clock";

import { createVideoHandoff, resumeSeconds } from "./video-handoff";

describe("inline video to media viewer", () => {
  test("only the tapped post and attachment inherit the feed position", () => {
    const handoff = createVideoHandoff();
    const inline = createPlaybackClock(14.75);
    handoff.offer("post", "movie", inline);
    expect(handoff.read("other", "movie")).toBeNull();
    expect(handoff.read("post", "other")).toBeNull();
    const viewer = handoff.read("post", "movie");
    expect(viewer?.get()).toBe(14.75);
    expect(handoff.read("post", "movie")).toBe(viewer);
    handoff.accept(inline);
    expect(handoff.read("post", "movie")).toBeNull();
    viewer?.set(26);
    expect(handoff.takeBack("post", "other")).toBeNull();
    expect(handoff.takeBack("post", "movie")).toBe(26);
    expect(handoff.takeBack("post", "movie")).toBeNull();
  });

  test("preserves a long viewing session across a feed source replacement", () => {
    let now = 0;
    const handoff = createVideoHandoff(() => now);
    const clock = createPlaybackClock(6);
    handoff.offer("post", "movie", clock);
    expect(handoff.takeBack("post", "movie")).toBeNull();
    handoff.accept(clock);
    now += 120_000;
    clock.set(57.25);
    handoff.leave(new Map([["movie", clock]]));
    now += 200;
    expect(handoff.takeBack("post", "movie")).toBe(57.25);
  });

  test("stale taps and abandoned returns expire, even when a row remounts", () => {
    let now = 0;
    const handoff = createVideoHandoff(() => now);
    const clock = createPlaybackClock(2);
    handoff.offer("post", "movie", clock);
    now += 31_000;
    expect(handoff.read("post", "movie")).toBeNull();
    handoff.offer("post", "movie", clock);
    handoff.accept(clock);
    now += 300_000;
    handoff.leave(new Map([["movie", clock]]));
    now += 31_000;
    expect(handoff.takeBack("post", "movie")).toBeNull();
  });

  test("a stale mount cannot consume a newer video tap", () => {
    const handoff = createVideoHandoff();
    const first = createPlaybackClock(3);
    const second = createPlaybackClock(8);
    handoff.offer("first", "a", first);
    handoff.offer("second", "b", second);
    handoff.accept(first);
    expect(handoff.read("second", "b")).toBe(second);
    expect(handoff.read("first", "a")).toBeNull();
  });

  test("use fractional playback times with an unknown duration and reset finished clips", () => {
    expect(resumeSeconds(35.125, 0)).toBe(35.125);
    expect(resumeSeconds(13.875, 14)).toBe(13.875);
    for (const seconds of [Number.NaN, -2, Infinity, 14, 14.5]) {
      expect(resumeSeconds(seconds, 14)).toBe(0);
    }
  });
});
