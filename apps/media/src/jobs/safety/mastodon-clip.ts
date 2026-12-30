import { createHash } from "node:crypto";
import { lookup } from "node:dns/promises";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import { redis, cacheRedis, mediaSafetyInput } from "@asm/db";
import { isPrivateOrReservedHost } from "@asm/protocols/contracts";
import {
  abortable,
  retryAfterMs,
  mastodonActorForPost,
  mastodonAttachmentSource,
  mastodonInventoryFor,
  mastodonPostId,
  mastodonAttachmentAllowed,
  mastodonInstance,
  mastodonAttachmentPath,
} from "@asm/protocols/discovery";
import sharp from "sharp";
import { z } from "zod";

import { extractVideoSamples } from "../../analyze/sources/video-samples";
import {
  probeMedia,
  runFfmpeg,
  enforceDecoderLimits,
} from "../../pipeline/transcode/ffmpeg";
import {
  reserveDownloads,
  ExternalMediaDownloadDeferredError,
} from "./download-budget";

export class ExpiredMastodonMediaError extends Error {
  constructor() {
    super("Mastodon media revision expired");
    this.name = "ExpiredMastodonMediaError";
  }
}

const maximum = 4 * 1024 * 1024;
export function clipOrigin(resource: string) {
  const url = new URL(resource, "https://local.invalid");
  const uri = mastodonPostId.parse(url.searchParams.get("uri"));
  const revision = z.iso
    .datetime({ offset: true })
    .parse(url.searchParams.get("revision"));
  if (resource !== mastodonAttachmentPath(uri, revision, 0)) {
    throw new Error("Invalid clip path");
  }
  return mastodonInstance.parse(new URL(uri).hostname);
}

async function download(source: string, photo = false) {
  const limit = photo ? 2 * 1024 * 1024 : maximum;
  const accepted = photo
    ? ["image/jpeg", "image/png", "image/webp"]
    : ["video/mp4"];
  const target = new URL(source);
  const host = target.hostname;
  const signal = AbortSignal.timeout(8000);
  const addresses = await abortable(lookup(host, { all: true }), signal);
  const selected =
    addresses.find((item) => item.family === 4) ??
    addresses.find((item) => item.family === 6);
  if (
    !selected ||
    addresses.some((item) => isPrivateOrReservedHost(item.address))
  ) {
    throw new Error("Invalid clip destination");
  }
  target.hostname =
    selected.family === 6 ? `[${selected.address}]` : selected.address;
  const response = await fetch(target, {
    headers: { host, accept: accepted.join(", ") },
    tls: { serverName: host },
    proxy: false,
    redirect: "error",
    signal,
  });
  if (
    response.status !== 200 ||
    !response.body ||
    !accepted.includes(
      response.headers.get("content-type")?.split(";")[0] ?? ""
    ) ||
    Number(response.headers.get("content-length")) > limit
  ) {
    await response.body?.cancel();
    const temporary =
      response.status === 408 ||
      response.status === 429 ||
      response.status >= 500;
    const delay = retryAfterMs(response.headers.get("retry-after")) ?? 30_000;
    throw new ExternalMediaDownloadDeferredError(
      `Mastodon ${photo ? "photo" : "clip"} unavailable (HTTP ${response.status})`,
      Date.now() + Math.max(1000, Math.min(delay, 300_000)),
      temporary ? response.status : 422
    );
  }
  const parts: Uint8Array[] = [];
  let size = 0;
  const reader = response.body.getReader();
  try {
    while (true) {
      // oxlint-disable-next-line no-await-in-loop -- Enforce the decoded size limit while reading the body.
      const next = await reader.read();
      if (next.done) {
        break;
      }
      size += next.value.byteLength;
      if (size > limit) {
        throw new ExternalMediaDownloadDeferredError(
          "Mastodon attachment exceeds byte limit",
          Date.now(),
          422
        );
      }
      parts.push(next.value);
    }
  } finally {
    await reader.cancel();
  }
  return Buffer.concat(parts);
}

export async function transcodeClip(bytes: Buffer, directory: string) {
  if (bytes.length > maximum || bytes.toString("ascii", 4, 8) !== "ftyp") {
    throw new Error("Invalid video container");
  }
  const original = path.join(directory, "source.mp4");
  const output = path.join(directory, "clip.mp4");
  await writeFile(original, bytes);
  const probe = await probeMedia(original);
  enforceDecoderLimits(probe, {
    maxDimension: 1920,
    maxFps: 60,
    maxBitrateKbps: 12_000,
    maxVideoDurationSec: 30,
  });
  if (
    !probe.video ||
    probe.video.codec !== "h264" ||
    !(probe.durationSec > 0) ||
    !probe.video.fps
  ) {
    throw new Error("Unsupported video stream");
  }
  await runFfmpeg(
    [
      "-f",
      "mov",
      "-i",
      original,
      "-map",
      "0:v:0",
      "-map",
      "0:a:0?",
      "-map_metadata",
      "-1",
      "-map_chapters",
      "-1",
      "-t",
      "30",
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-pix_fmt",
      "yuv420p",
      "-vf",
      // Keep the original pixels of smaller clips instead of encoding interpolated frames.
      "scale='min(iw,720)':'min(ih,720)':force_original_aspect_ratio=decrease:force_divisible_by=2",
      "-maxrate",
      "800k",
      "-bufsize",
      "900k",
      "-c:a",
      "aac",
      "-b:a",
      "96k",
      "-movflags",
      "+faststart",
      output,
    ],
    25_000
  );
  const clip = await readFile(output);
  if (!clip.length || clip.length > maximum) {
    throw new Error("Clip exceeds playback limit");
  }
  const paths: string[] = [];
  await extractVideoSamples(output, paths);
  if (!paths[0]) {
    throw new Error("Missing video samples");
  }
  return { clip, paths, poster: await readFile(paths[0]) };
}

export async function encodeReviewedPhoto(
  raw: Buffer,
  encode = (size: number, quality: number, seconds: number) =>
    sharp(raw, { limitInputPixels: 16_000_000, failOn: "error" })
      .rotate()
      .resize(size, size, { fit: "inside", withoutEnlargement: true })
      .jpeg({ quality })
      .timeout({ seconds })
      .toBuffer()
) {
  const info = await sharp(raw, {
    limitInputPixels: 16_000_000,
    failOn: "error",
  }).metadata();
  if (!["png", "jpeg", "webp"].includes(info.format) || (info.pages ?? 1) > 1) {
    throw new Error("Unsupported photo");
  }
  // A timed-out libvips pipeline is killed. Rebuild from the same verified
  // buffer once, without repeating the download or changing the output quality.
  let bytes: Buffer;
  try {
    bytes = await encode(1200, 82, 3);
  } catch (error) {
    if (!(
      error instanceof Error && /^timeout: \d+% complete/iu.test(error.message)
    )) {
      throw error;
    }
    bytes = await encode(1200, 82, 6);
  }
  if (bytes.length > 196_608) {
    bytes = await encode(640, 68, 3);
  }
  if (bytes.length > 196_608) {
    throw new Error("Oversized photo");
  }
  return bytes;
}

async function preparePhotos(
  input: ReturnType<typeof mediaSafetyInput>,
  directory: string,
  origin: string,
  sources: string[],
  current: () => Promise<string[]>
) {
  if (
    sources.some(
      (source) =>
        !mastodonAttachmentAllowed(origin, source) || source.endsWith(".mp4")
    )
  ) {
    throw new Error("Unverified photo origin");
  }
  await reserveDownloads("asm:mastodon:downloads", sources.length, 36);
  const photos: {
    output: string;
    source: string;
    bytes: Buffer;
    digest: string;
  }[] = [];
  for (const [index, source] of sources.entries()) {
    // oxlint-disable-next-line no-await-in-loop -- Decode one bounded attachment at a time.
    const raw = await download(source, true);
    if (
      raw.toString("hex", 0, 3) !== "ffd8ff" &&
      raw.toString("hex", 0, 8) !== "89504e470d0a1a0a" &&
      !(
        raw.toString("ascii", 0, 4) === "RIFF" &&
        raw.toString("ascii", 8, 12) === "WEBP"
      )
    ) {
      throw new Error("Invalid raster header");
    }
    // oxlint-disable-next-line no-await-in-loop -- Decode one bounded raster at a time.
    const bytes = await encodeReviewedPhoto(raw);
    const output = path.join(directory, `photo-${index}.jpg`);
    // oxlint-disable-next-line no-await-in-loop -- Keep decoded image memory bounded.
    await writeFile(output, bytes);
    photos.push({
      output,
      source,
      bytes,
      digest: createHash("sha256").update(bytes).digest("hex"),
    });
  }
  return {
    paths: photos.map((p) => p.output),
    async publish() {
      if (JSON.stringify(await current()) !== JSON.stringify(sources)) {
        throw new ExpiredMastodonMediaError();
      }
      const batch = cacheRedis.multi();
      for (const photo of photos) {
        batch.set(
          `asm:thumbnail:mastodon:${photo.digest}`,
          photo.bytes,
          "EX",
          120
        );
      }
      await batch
        .set(
          `${input.key}:photos`,
          JSON.stringify(
            photos.map(({ source, digest }) => ({ source, digest }))
          ),
          "EX",
          120
        )
        .exec();
    },
  };
}
export async function prepareMastodonMedia(
  input: ReturnType<typeof mediaSafetyInput>,
  directory: string
) {
  const [resource] = input.images;
  if (!resource?.startsWith("/api/protocols/mastodon/attachment?")) {
    return;
  }
  if (
    process.env.ASM_MASTODON_READS === "0" ||
    input.images.length > 4 ||
    mediaSafetyInput(input.images, input.text).key !== input.key
  ) {
    throw new Error("Invalid video safety job");
  }
  const origin = clipOrigin(resource);
  const inventory = mastodonInventoryFor(origin);
  const params = new URL(resource, "https://local.invalid").searchParams;
  const uri = mastodonPostId.parse(params.get("uri"));
  const id = uri.split("/").at(-1);
  const revision = params.get("revision") ?? "";
  if (
    input.images.some(
      (image, index) => image !== mastodonAttachmentPath(uri, revision, index)
    )
  ) {
    throw new Error("Mixed Mastodon media");
  }
  // Use one complete source set for the revision. Recheck every fence at publication.
  const current = async () => {
    const result = await redis.eval(
      `if redis.call('EXISTS',KEYS[3],KEYS[4])>0 or redis.call('GET',KEYS[5])~=ARGV[1] then return nil end
local key=KEYS[6]
if redis.call('EXISTS',key)==0 then
 if redis.call('EXISTS',KEYS[1])==0 then return nil end
 key=KEYS[2]
end
return redis.call('HMGET',key,unpack(ARGV,2))`,
      6,
      inventory,
      `${inventory}:clips`,
      `${inventory}:withdrawn:${id}`,
      `${inventory}:restricted:${mastodonActorForPost(uri)}`,
      `${inventory}:revision:${id}`,
      `${inventory}:direct:${id}`,
      Date.parse(revision),
      ...input.images
    );
    if (result === null || (Array.isArray(result) && result.includes(null))) {
      throw new ExpiredMastodonMediaError();
    }
    return z
      .array(mastodonAttachmentSource)
      .length(input.images.length)
      .parse(result);
  };
  const sources = await current();
  const [source] = sources;
  if (!source.endsWith(".mp4")) {
    return preparePhotos(input, directory, origin, sources, current);
  }
  if (!mastodonAttachmentAllowed(origin, source) || input.images.length !== 1) {
    throw new Error("Unverified video origin");
  }
  await reserveDownloads("asm:mastodon:video:downloads", 1, 8);
  const { clip, paths, poster } = await transcodeClip(
    await download(source),
    directory
  );
  return {
    paths,
    async publish() {
      const latest = await current();
      if (latest[0] !== source) {
        throw new ExpiredMastodonMediaError();
      }
      const digest = createHash("sha256").update(clip).digest("hex");
      const key = `${input.key}:clip`;
      await cacheRedis
        .multi()
        .set(key, clip, "EX", 120)
        .set(`${key}:poster`, poster, "EX", 120)
        .set(
          `${key}:manifest`,
          JSON.stringify({
            source,
            digest,
            poster: createHash("sha256").update(poster).digest("hex"),
          }),
          "EX",
          120
        )
        .exec();
    },
  };
}
