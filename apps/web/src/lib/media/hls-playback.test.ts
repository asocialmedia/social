import { expect, test } from "bun:test";

import { hlsPlaybackMode, playbackUpgrade } from "./hls-playback";

test("browsers advertising native HLS still use the supported MSE player", () => {
  expect(hlsPlaybackMode(true, true)).toBe("hls.js");
  expect(hlsPlaybackMode(true, false)).toBe("hls.js");
});

test("native HLS remains available on devices without MSE support", () => {
  expect(hlsPlaybackMode(false, true)).toBe("native");
  expect(hlsPlaybackMode(false, false)).toBe("unsupported");
});

test("stalled uploads switch to a published stream and reload the MP4 at most once", () => {
  expect(playbackUpgrade({}, false)).toBeNull();
  expect(playbackUpgrade({ progressive: true }, false)).toBe("mp4");
  expect(playbackUpgrade({ progressive: true }, true)).toBeNull();
  expect(playbackUpgrade({ progressive: true, hls: true }, true)).toBe("hls");
});
