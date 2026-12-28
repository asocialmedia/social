import { expect, test } from "bun:test";

import { chromium } from "playwright-core";

const executablePath = process.env.CHROME_PATH;
const fixture = process.env.ASM_TEST_VIDEO_PATH;

// Use a local high-bitrate SDR clip. No file content leaves the browser.
test.skipIf(!executablePath || !fixture)(
  "Chrome can encode and cancel video without leaving temporary files",
  async () => {
    if (!fixture) {
      throw new Error("Missing test video");
    }
    const build = await Bun.build({
      entrypoints: [`${import.meta.dir}/prepare-video.ts`],
      target: "browser",
    });
    expect(build.success).toBe(true);
    const browser = await chromium.launch({ executablePath });
    try {
      const page = await browser.newPage();
      await page.route("**/*", (route) =>
        route.fulfill({ contentType: "text/html", body: '<input type="file">' })
      );
      await page.goto("http://localhost/");
      await page.locator("input").setInputFiles(fixture);
      const result = await page.evaluate(
        async (script) => {
          const url = URL.createObjectURL(
            new Blob([script], { type: "text/javascript" })
          );
          const { prepareVideo }: typeof import("./prepare-video") =
            await import(url);
          URL.revokeObjectURL(url);
          const file = document.querySelector("input")?.files?.[0];
          if (!file) {
            throw new Error("Missing browser fixture");
          }
          const marked = new File(
            [
              file,
              new Uint8Array([0, 0, 0, 24, 117, 117, 105, 100]),
              new Uint8Array(16),
            ],
            "marked.mp4",
            { type: "video/mp4" }
          );
          if (
            await prepareVideo(marked, undefined, () => {
              throw new Error("Encoder started for marked input");
            })
          ) {
            throw new Error("Expected an original-file fallback");
          }
          const prepared = await prepareVideo(file, undefined, () => {
            // No progress display in this test.
          });
          if (!prepared) {
            throw new Error("Fixture or browser is ineligible for conversion");
          }
          const video = document.createElement("video");
          video.src = URL.createObjectURL(prepared.file);
          // oxlint-disable-next-line promise/avoid-new -- metadata events have no promise API
          await new Promise<void>((resolve, reject) => {
            video.addEventListener("loadedmetadata", () => resolve(), {
              once: true,
            });
            video.addEventListener("error", reject, { once: true });
          });
          const dimensions = [video.videoWidth, video.videoHeight];
          URL.revokeObjectURL(video.src);
          await prepared.dispose();
          const controller = new AbortController();
          const cancelled = await prepareVideo(file, controller.signal, (n) => {
            if (n > 0) {
              controller.abort();
            }
          }).catch((error: unknown) => {
            if (!controller.signal.aborted) {
              throw error;
            }
            return null;
          });
          if (cancelled) {
            throw new Error("Unexpected result after cancellation");
          }
          const root = await navigator.storage.getDirectory();
          const remaining = [];
          for await (const key of root.keys()) {
            remaining.push(key);
          }
          return {
            remaining,
            aborted: controller.signal.aborted,
            dimensions,
            size: prepared.file.size,
            original: file.size,
          };
        },
        await build.outputs[0].text()
      );
      expect(result.aborted).toBe(true);
      expect(result.remaining).toEqual([]);
      expect(result.size).toBeGreaterThan(0);
      expect(result.size).toBeLessThan(result.original);
      expect(Math.min(...result.dimensions)).toBeGreaterThan(0);
    } finally {
      await browser.close();
    }
  },
  120_000
);
