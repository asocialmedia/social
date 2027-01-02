import { readFile } from "node:fs/promises";
import path from "node:path";

import {
  MEDIA_PIPELINE_VERSION,
  STICKER_MAX_CANVAS_DIMENSION,
  STICKER_THUMBNAIL_DIMENSION,
  zephSticker,
} from "@asm/media";
import sharp from "sharp";

function variant(name: string, body: Buffer, size: number) {
  return {
    body,
    durationMs: null,
    height: size,
    pipelineVersion: MEDIA_PIPELINE_VERSION,
    sizeBytes: body.length,
    variant: name,
    width: size,
  };
}

async function loadArtwork(id: string, asset: string) {
  try {
    return await readArtwork(asset);
  } catch (error) {
    artwork.delete(id);
    throw error;
  }
}

async function readArtwork(asset: string) {
  const root = process.cwd();
  const web =
    path.basename(root) === "web" ? root : path.join(root, "apps", "web");
  const full = await readFile(path.join(web, "public", asset));
  const thumb = await sharp(full)
    .resize(STICKER_THUMBNAIL_DIMENSION)
    .webp()
    .toBuffer();
  return {
    full: variant("full", full, STICKER_MAX_CANVAS_DIMENSION),
    thumbnail: variant("thumb", thumb, STICKER_THUMBNAIL_DIMENSION),
  };
}

// Only catalogue entries can populate this bounded cache or resolve to disk.
const artwork = new Map<string, ReturnType<typeof readArtwork>>();
export function packagedSticker(id: string) {
  const sticker = zephSticker(id);
  if (!sticker) {
    return null;
  }
  let result = artwork.get(id);
  if (!result) {
    result = loadArtwork(id, sticker.path);
    artwork.set(id, result);
  }
  return result;
}
