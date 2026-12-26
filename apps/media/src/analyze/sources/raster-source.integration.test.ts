import { afterAll, expect, test } from "bun:test";
import { mkdtemp, readdir, rm, truncate } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import sharp from "sharp";

import { getS3 } from "../../storage/s3";
import { withStorageRequests } from "../../test-support/object-storage";
import { downloadAnalysisRaster } from "./raster-source";

if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error("Run raster source tests with bun run test --integration.");
}

const directory = await mkdtemp(path.join(tmpdir(), "asm-raster-fallback-"));
const prefix = `raster-fixture/${crypto.randomUUID()}`;
const storage = getS3();
const key = (name: string) => `${prefix}/${name}`;
const legacy = await sharp({
  create: { background: "green", channels: 3, height: 12, width: 15 },
})
  .webp()
  .toBuffer();
legacy.writeUInt32LE(legacy.length - 20, 8);
await Promise.all([
  storage.write(key("legacy"), legacy),
  storage.write(key("corrupt"), "not an image"),
  sharp({ create: { background: "red", channels: 3, height: 16, width: 20 } })
    .png()
    .toBuffer()
    .then((bytes) => storage.write(key("valid"), bytes)),
]);

afterAll(async () => {
  sharp.cache(false);
  await rm(directory, { force: true, recursive: true });
});

test("missing and unsupported derivatives fall back to a decodable source", async () => {
  const output = path.join(directory, "result.jpg");
  const reads: string[] = [];
  const result = await withStorageRequests(
    (request) => {
      if (request.method === "GET") {
        reads.push(new URL(request.url).pathname.split("/").at(-1) ?? "");
      }
      return Promise.resolve();
    },
    () =>
      downloadAnalysisRaster(
        ["missing", "corrupt", "valid", "valid"].map(key),
        output
      )
  );
  expect(result).toBe(output);
  expect(reads).toEqual(["missing", "corrupt", "valid"]);
  const metadata = await sharp(output).metadata();
  expect(metadata.format).toBe("jpeg");
  expect(await readdir(directory)).not.toContain("result.jpg-input");
});

test("exhausted sources report decode versus storage failures and remove partial files", async () => {
  const output = path.join(directory, "failed.jpg");
  await expect(
    downloadAnalysisRaster(["missing", "corrupt"].map(key), output)
  ).rejects.toMatchObject({
    attempts: 2,
    decodeFailures: 1,
    name: "AnalysisRasterError",
  });
  expect(await Bun.file(output).exists()).toBe(false);
  expect(await Bun.file(`${output}-input`).exists()).toBe(false);
  expect(await downloadAnalysisRaster([], output)).toBeNull();
});

test("analysis repairs the exact legacy WebP header without modifying stored bytes", async () => {
  const output = path.join(directory, "repaired.jpg");
  expect(await downloadAnalysisRaster([key("legacy")], output)).toBe(output);
  const metadata = await sharp(output).metadata();
  expect(metadata.format).toBe("jpeg");
  expect(
    Buffer.from(await storage.file(key("legacy")).arrayBuffer()).equals(legacy)
  ).toBe(true);
});

test("oversized non-WebP RIFF files skip in-memory repair and fall back to a valid image", async () => {
  const input = path.join(directory, "oversized.riff");
  await Bun.write(input, "RIFF0000WAVE");
  await truncate(input, 50 * 1024 * 1024 + 1);
  await storage.write(key("oversized"), Bun.file(input));
  const output = path.join(directory, "bounded.jpg");
  expect(
    await downloadAnalysisRaster(["oversized", "valid"].map(key), output)
  ).toBe(output);
  const metadata = await sharp(output).metadata();
  expect(metadata.format).toBe("jpeg");
});
