import { expect, test } from "bun:test";

import { derivativeReferenceKey, publishHlsFiles } from "./hls-publication";

test("only publish the master after bounded child uploads finish", async () => {
  const files = Array.from({ length: 13 }, (_, i) => `seg-${i}.m4s`);
  let active = 0;
  let peak = 0;
  const completed: string[] = [];
  await publishHlsFiles(["master.m3u8", ...files], async (file) => {
    active += 1;
    peak = Math.max(peak, active);
    await Bun.sleep(2);
    completed.push(file);
    active -= 1;
  });
  expect(peak).toBe(4);
  expect(completed.at(-1)).toBe("master.m3u8");
  expect(completed.length).toBe(files.length + 1);
});

test("partial failure drains concurrent writes and never exposes a broken master", async () => {
  const completed: string[] = [];
  await expect(
    publishHlsFiles(["init.mp4", "seg.m4s", "master.m3u8"], async (file) => {
      if (file === "seg.m4s") {
        throw new Error("upload failed");
      }
      await Bun.sleep(5);
      completed.push(file);
    })
  ).rejects.toThrow("upload failed");
  expect(completed).toEqual(["init.mp4"]);
});

test("failure cleanup protects the exact published generation", () => {
  expect(derivativeReferenceKey("derived/v4/a/g1/hls/seg-1.m4s")).toBe(
    "derived/v4/a/g1/hls/master.m3u8"
  );
  expect(derivativeReferenceKey("derived/v4/a/g2/hls/init.mp4")).toBe(
    "derived/v4/a/g2/hls/master.m3u8"
  );
  expect(derivativeReferenceKey("derived/v4/a/g2/clip.mp4")).toBe(
    "derived/v4/a/g2/clip.mp4"
  );
});
