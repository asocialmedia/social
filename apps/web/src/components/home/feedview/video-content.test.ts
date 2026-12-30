import { expect, test } from "bun:test";

import { isClickInVideoContent } from "./video-content";

test("video taps stay inside the visible picture after metadata loads", () => {
  const video = {
    getBoundingClientRect: () => ({
      height: 400,
      left: 20,
      top: 10,
      width: 400,
    }),
    videoWidth: 0,
    videoHeight: 0,
  };
  const hit = (x: number, y: number) => isClickInVideoContent(x, y, video);
  expect(hit(35, 20)).toBe(true);
  video.videoHeight = 200;
  video.videoWidth = 400;
  expect(hit(35, 20)).toBe(false);
  expect(hit(35, 110)).toBe(true);
  expect(hit(420, 310)).toBe(true);
  expect(hit(421, 310)).toBe(false);
  expect(hit(35, 311)).toBe(false);
});
