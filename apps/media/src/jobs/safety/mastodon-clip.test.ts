import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { probeMedia, runFfmpeg } from "../../pipeline/transcode/ffmpeg";
import { transcodeClip } from "./mastodon-clip";

for (const [width, height, outputWidth, outputHeight] of [
  [320, 180, 320, 180],
  [576, 960, 432, 720],
]) {
  test(`Mastodon clip review preserves aspect and avoids upscaling ${width}x${height}`, async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "asm-clip-"));
    try {
      const source = path.join(directory, "test.mp4");
      await runFfmpeg(
        [
          "-f",
          "lavfi",
          "-i",
          `testsrc2=size=${width}x${height}:duration=1:rate=12`,
          "-c:v",
          "libx264",
          "-pix_fmt",
          "yuv420p",
          source,
        ],
        10_000
      );
      const result = await transcodeClip(await readFile(source), directory);
      expect(result.paths.length).toBeGreaterThan(0);
      expect(result.poster.length).toBeGreaterThan(0);
      const { video } = await probeMedia(path.join(directory, "clip.mp4"));
      expect(video).toMatchObject({
        width: outputWidth,
        height: outputHeight,
        codec: "h264",
      });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }, 30_000);
}
