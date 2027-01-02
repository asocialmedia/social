import { expect, test } from "bun:test";

import {
  STICKER_STATIC_MAX_OUTPUT_BYTES,
  STICKER_THUMBNAIL_MAX_OUTPUT_BYTES,
  ZEPH_STICKERS,
} from "@asm/media";
import sharp from "sharp";

import { packagedSticker } from "./zeph-source";

test("only packaged Zeph IDs can read local artwork", () => {
  for (const id of [
    "zeph:../private",
    "zeph:01-wave.webp",
    "zeph:25-test",
    "private-id",
    "/etc/passwd",
  ]) {
    expect(packagedSticker(id)).toBeNull();
  }
});

test("the complete Zeph pack has valid full and thumbnail WebPs for delivery", async () => {
  expect(new Set(ZEPH_STICKERS.map(({ id }) => id)).size).toBe(24);
  await Promise.all(
    ZEPH_STICKERS.map(async ({ id }) => {
      const source = packagedSticker(id);
      expect(packagedSticker(id)).toBe(source);
      if (!source) {
        throw new Error(id);
      }
      const { full, thumbnail } = await source;
      expect(full.sizeBytes).toBeLessThanOrEqual(
        STICKER_STATIC_MAX_OUTPUT_BYTES
      );
      expect(thumbnail.sizeBytes).toBeLessThanOrEqual(
        STICKER_THUMBNAIL_MAX_OUTPUT_BYTES
      );
      expect(await sharp(full.body).metadata()).toMatchObject({
        format: "webp",
        hasAlpha: true,
        height: 512,
        width: 512,
      });
      expect(await sharp(thumbnail.body).metadata()).toMatchObject({
        format: "webp",
        hasAlpha: true,
        height: 128,
        width: 128,
      });
    })
  );
});
