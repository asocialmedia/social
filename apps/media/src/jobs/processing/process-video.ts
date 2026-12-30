// Video processing: probe, scene-aware poster, progressive MP4 for social
// clips, HLS ladder for long-form. Encoding is software x264 (VPS reality);
// hardware acceleration stays a future opt-in.

import { randomUUID } from "node:crypto";

import { prisma } from "@asm/db";
import {
  derivativeKey,
  derivativeName,
  MEDIA_PIPELINE_VERSION,
  planVideoOutputs,
} from "@asm/media";
import type { MediaLimits } from "@asm/media";

import { mediaLogger, withSpan } from "../../observability/log";
import {
  enforceDecoderLimits,
  extractGrayPixels,
  runFfmpeg,
  withTimeout,
  FfmpegError,
  probeMedia,
} from "../../pipeline/transcode/ffmpeg";
import type { ProbeResult } from "../../pipeline/transcode/ffmpeg";
import { workerEnv } from "../../runtime/env";
import { getS3 } from "../../storage/s3";
import { persistMediaDerivatives } from "./derivatives";
import { publishHlsFiles } from "./hls-publication";

const PROGRESSIVE_MAX_HEIGHT = 1080;

export async function processMediaVideo(input: {
  // Isolated output prefix for safe retries and upgrades.
  storageId?: string;
  mediaId: string;
  sourcePath: string;
  uploadedKeys?: string[];
  limits: MediaLimits;
}): Promise<void> {
  await withSpan(
    "job.media-process-video",
    async () => {
      const startedAt = Date.now();
      const s3 = getS3();
      // Bounded probe: a malformed container that hangs ffprobe must not
      // pin a worker slot until BullMQ retries run out.
      let probe: ProbeResult = await withTimeout(
        probeMedia(input.sourcePath),
        input.limits.processingTimeoutMs,
        "video probe timed out"
      );

      if (!probe.video) {
        throw new FfmpegError("video stream missing despite scan pass");
      }

      // Decoder ceilings before any encode work: over-limit streams are a
      // policy rejection, not a transient failure - let the error bubble so
      // the failed handler marks the row after retries exhaust.
      enforceDecoderLimits(probe, {
        maxBitrateKbps: input.limits.maxBitrateKbps,
        maxDimension: input.limits.maxDimension,
        maxFps: input.limits.maxFps,
        maxVideoDurationSec: input.limits.maxVideoDurationSec,
      });

      // Optional gust "sound": an uploaded audio track that REPLACES the
      // video's own audio. The audio is downloaded and remuxed over the clip
      // (video stream copied, audio transcoded to AAC, shortest duration) so
      // every derivative below - poster, MP4, HLS - carries the new track.
      const overlay = await prisma.orm.public.PostMedia.select(
        "audioOverlayId",
        "hasHls"
      )
        .where({ id: input.mediaId })
        .first();
      if (overlay?.audioOverlayId) {
        const audio = await prisma.orm.public.PostMedia.select(
          "originalKey",
          "publishedKey"
        )
          .where({ id: overlay.audioOverlayId })
          .first();
        const audioKey = audio?.publishedKey ?? audio?.originalKey;
        if (audioKey) {
          const overlayPath = `/tmp/asm-audio-overlay-${input.mediaId}-${randomUUID()}`;
          const writer = Bun.file(overlayPath).writer();
          const reader = s3.file(audioKey).stream().getReader();
          for (;;) {
            // oxlint-disable-next-line no-await-in-loop -- ordered stream consumption
            const { done, value } = await reader.read();
            if (done) {
              break;
            }
            writer.write(value);
          }
          await writer.end();
          reader.releaseLock();

          const remuxedPath = `${input.sourcePath}-remuxed.mp4`;
          try {
            await runFfmpeg(
              [
                "-i",
                input.sourcePath,
                "-i",
                overlayPath,
                "-map",
                "0:v:0",
                "-map",
                "1:a:0",
                "-c:v",
                "copy",
                "-c:a",
                "aac",
                "-b:a",
                "192k",
                "-shortest",
                remuxedPath,
              ],
              input.limits.processingTimeoutMs
            );
            // The video stream is bit-identical, but duration and the audio
            // stream changed: re-probe so downstream decisions (poster seek,
            // HLS plan, tech metadata) see the remuxed reality.
            input.sourcePath = remuxedPath;
            probe = await withTimeout(
              probeMedia(input.sourcePath),
              input.limits.processingTimeoutMs,
              "remuxed probe timed out"
            );
            if (!probe.video) {
              throw new FfmpegError("remuxed video stream missing");
            }
            mediaLogger.info(
              { audioMediaId: overlay.audioOverlayId, mediaId: input.mediaId },
              "audio overlay remuxed"
            );
          } catch (error) {
            mediaLogger.warn(
              {
                error: String(error),
                mediaId: input.mediaId,
              },
              "audio overlay remux failed, falling back to original audio"
            );
          } finally {
            try {
              await Bun.file(overlayPath).delete();
            } catch {
              // Temp cleanup is best-effort.
            }
          }
        } else {
          mediaLogger.warn(
            { audioMediaId: overlay.audioOverlayId, mediaId: input.mediaId },
            "audio overlay missing its storage key, keeping original audio"
          );
        }
      }

      // probe may have been reassigned by the remux above; re-assert the
      // invariant before touching video fields.
      if (!probe.video) {
        throw new FfmpegError("video stream missing despite scan pass");
      }

      // Rotation metadata is applied physically so every derivative is
      // upright without client-side handling.
      const rotationFilter =
        probe.video.rotation === 0
          ? []
          : [`-display_rotation`, String(-probe.video.rotation)];
      const hdr = ["smpte2084", "arib-std-b67"].includes(
        probe.video.colorTransfer ?? ""
      );
      const toneMap = hdr
        ? "zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv,"
        : "";
      const progressiveScale = `${toneMap}scale=w='if(gte(iw,ih),-2,min(iw,${PROGRESSIVE_MAX_HEIGHT}))':h='if(gte(iw,ih),min(ih,${PROGRESSIVE_MAX_HEIGHT}),-2)'`;

      const plan = planVideoOutputs({
        durationSec: probe.durationSec,
        srcHeight: probe.video.height,
        srcWidth: probe.video.width,
      });

      const derivatives: PrismaDerivativeInsert[] = [];

      // 1. Scene-aware poster: sample candidate frames across the timeline,
      // score by luminance variance (reject black/solid frames), pick best.
      // This derivative is COMMITTED IMMEDIATELY after encoding (upload +
      // createMany right here) rather than batched with the transcodes below:
      // the row already reads READY at this point, so feed thumbnails hit
      // /api/media/{id}?thumb=1 in the seconds between publish and the end
      // of the MP4/HLS pipeline - deferring the poster row to the final
      // insert made every such request serve the gray SVG placeholder for
      // the whole encode, and browsers cached that placeholder for 60s.
      const posterPath = `${input.sourcePath}-poster.jpg`;
      const posterSeek = await pickPosterTimestamp(input.sourcePath, probe);
      await runFfmpeg(
        [
          ...rotationFilter,
          "-ss",
          String(posterSeek),
          "-i",
          input.sourcePath,
          "-frames:v",
          "1",
          ...(hdr ? ["-vf", toneMap.slice(0, -1)] : []),
          "-map_metadata",
          "-1",
          "-q:v",
          "2",
          posterPath,
        ],
        input.limits.processingTimeoutMs / 2
      );
      const posterKey = derivativeKey(
        MEDIA_PIPELINE_VERSION,
        input.storageId ?? input.mediaId,
        derivativeName("poster", "default", "jpg")
      );
      await s3.write(posterKey, Bun.file(posterPath));
      input.uploadedKeys?.push(posterKey);

      const blurDataUrl = await new Bun.Image(
        await Bun.file(posterPath).arrayBuffer(),
        {
          maxPixels: input.limits.maxPixelCount,
        }
      ).placeholder();

      // Thumb variant for feed tiles (720w high-DPI retina crispness)
      const thumbPath = `${input.sourcePath}-poster-thumb.jpg`;
      const thumbWidth = 720;
      await runFfmpeg(
        [
          "-i",
          posterPath,
          "-vf",
          `scale=min(${thumbWidth}\\,iw):-2`,
          "-q:v",
          "2",
          "-map_metadata",
          "-1",
          thumbPath,
        ],
        input.limits.processingTimeoutMs / 4
      ).catch(() => null);
      if (Bun.file(thumbPath).size > 0) {
        const thumbKey = derivativeKey(
          MEDIA_PIPELINE_VERSION,
          input.storageId ?? input.mediaId,
          derivativeName("poster-thumb", "default", "jpg")
        );
        await s3.write(thumbKey, Bun.file(thumbPath));
        input.uploadedKeys?.push(thumbKey);
        await prisma.transaction((transaction) =>
          persistMediaDerivatives(transaction, input.mediaId, [
            {
              key: thumbKey,
              kind: "poster-thumb",
              mimeType: "image/jpeg",
              pipelineVersion: MEDIA_PIPELINE_VERSION,
              variant: "default",
            },
          ])
        );
      }

      // Publish the poster + LQIP before the expensive transcodes: the
      // serving route can then hand feed cards the real frame seconds
      // earlier, and a mid-MP4 crash still leaves the thumbnail live.
      // skipDuplicates keeps a retry idempotent (unique [mediaId,kind,variant]).
      await prisma.transaction((transaction) =>
        persistMediaDerivatives(transaction, input.mediaId, [
          {
            durationMs: Math.round(probe.durationSec * 1000),
            key: posterKey,
            kind: "poster",
            mimeType: "image/jpeg",
            pipelineVersion: MEDIA_PIPELINE_VERSION,
            variant: "default",
          },
        ])
      );
      await prisma.orm.public.PostMedia.where({
        id: input.mediaId,
      }).updateFirst({
        blurDataUrl,
        thumbnailKey: posterKey,
      });
      const posterRow = {
        durationMs: Math.round(probe.durationSec * 1000),
        key: posterKey,
        kind: "poster",
        mimeType: "image/jpeg",
        pipelineVersion: MEDIA_PIPELINE_VERSION,
        variant: "default",
      } as const;
      derivatives.push(posterRow);

      const hlsDir = `${input.sourcePath}-hls`;
      const published = new Set<string>();
      const publishStage = async (first: number, end: number) => {
        if (first >= end) {
          return;
        }
        await Bun.$`mkdir -p ${hlsDir}`.quiet();
        const rungs = plan.hlsLadder.slice(0, end);
        for (let index = first; index < rungs.length; index += 1) {
          const rung = rungs[index];
          if (!rung) {
            continue;
          }
          const variantPath = `${hlsDir}/${rung.variant}.m3u8`;
          const segmentPattern = `${hlsDir}/seg-${rung.variant}-%04d.m4s`;
          await runFfmpeg(
            [
              ...rotationFilter,
              "-i",
              input.sourcePath,
              "-vf",
              `${toneMap}scale=w='if(gte(iw,ih),-2,${rung.height})':h='if(gte(iw,ih),${rung.height},-2)'`,
              "-c:v",
              "libx264",
              "-preset",
              "veryfast",
              "-crf",
              "20",
              "-maxrate",
              `${rung.videoKbps}k`,
              "-bufsize",
              `${rung.videoKbps * 2}k`,
              "-force_key_frames",
              "expr:gte(t,n_forced*2)",
              "-map",
              "0:v:0",
              "-map",
              "0:a:0?",
              "-sc_threshold",
              "0",
              "-pix_fmt",
              "yuv420p",
              "-c:a",
              "aac",
              "-b:a",
              `${rung.audioKbps}k`,
              "-map_metadata",
              "-1",
              "-f",
              "hls",
              "-hls_time",
              "2",
              "-hls_playlist_type",
              "vod",
              "-hls_flags",
              "independent_segments",
              "-hls_segment_type",
              "fmp4",
              "-hls_fmp4_init_filename",
              `init-${rung.variant}.mp4`,
              "-hls_segment_filename",
              segmentPattern,
              variantPath,
            ],
            input.limits.processingTimeoutMs
          );

          // Master playlist on the last pass. RESOLUTION must be concrete
          // pixels: compute the even-aligned width from the source aspect.
          if (index === rungs.length - 1 && probe.video) {
            const aspect =
              probe.video.width > 0 && probe.video.height > 0
                ? probe.video.width / probe.video.height
                : 16 / 9;
            // Advertise frame rate without claiming an unverified H.264 profile.
            const FRAME_RATE =
              Number.isFinite(probe.video.fps) && probe.video.fps > 0
                ? probe.video.fps.toFixed(3).replace(/\.?0+$/, "")
                : "30";

            const masterLines = [
              "#EXTM3U",
              "#EXT-X-VERSION:7",
              ...(end < plan.hlsLadder.length
                ? [
                    '#EXT-X-SESSION-DATA:DATA-ID="cc.asocialmedia.processing",VALUE="1"',
                  ]
                : []),
              ...rungs.map((entry) => {
                const width =
                  aspect >= 1
                    ? Math.round((entry.height * aspect) / 2) * 2
                    : entry.height;
                const height =
                  aspect >= 1
                    ? entry.height
                    : Math.round(entry.height / aspect / 2) * 2;
                return `#EXT-X-STREAM-INF:BANDWIDTH=${Math.ceil((entry.videoKbps + (probe.audio ? entry.audioKbps : 0)) * 1100)},RESOLUTION=${width}x${height},FRAME-RATE=${FRAME_RATE}\n${entry.variant}.m3u8`;
              }),
            ].join("\n");
            await Bun.write(`${hlsDir}/master.m3u8`, `${masterLines}\n`);
          }
        }

        const files = await Array.fromAsync(
          new Bun.Glob("*").scan({ cwd: hlsDir })
        );
        const keyFor = (entry: string) =>
          derivativeKey(
            MEDIA_PIPELINE_VERSION,
            input.storageId ?? input.mediaId,
            `hls/${entry}`
          );
        await publishHlsFiles(
          files.filter((entry) => !published.has(entry)),
          async (entry) => {
            const key = keyFor(entry);
            await s3.write(key, Bun.file(`${hlsDir}/${entry}`));
            if (!published.has(entry)) {
              input.uploadedKeys?.push(key);
            }
            published.add(entry);
          }
        );
        if (first === 0) {
          await prisma.transaction(async (transaction) => {
            await persistMediaDerivatives(transaction, input.mediaId, [
              {
                durationMs: Math.round(probe.durationSec * 1000),
                key: keyFor("master.m3u8"),
                kind: "hls",
                mimeType: "application/vnd.apple.mpegurl",
                pipelineVersion: MEDIA_PIPELINE_VERSION,
                variant: "master",
              },
            ]);
            await transaction.orm.public.PostMedia.where({
              id: input.mediaId,
              status: "READY",
            }).updateFirst({ hasHls: true });
          });
        }
        mediaLogger.info(
          {
            event: "media.hls.published",
            mediaId: input.mediaId,
            levels: end,
            elapsedMs: Date.now() - startedAt,
          },
          "Published playable HLS ladder"
        );
      };

      // A complete low-bandwidth rendition is playable while the MP4 and
      // higher levels encode. Keep an existing ladder live during upgrades.
      const initialLevels = plan.hls && !overlay?.hasHls ? 1 : 0;
      if (initialLevels) {
        await publishStage(0, initialLevels);
      }

      // 2. Progressive MP4 (social clips): H.264 High + AAC, faststart.
      // CRF 20 keeps re-encoded clips visually transparent next to the
      // original upload; CRF 23 reads as noticeably softer on phones.
      let progressiveSize = Number.POSITIVE_INFINITY;
      if (plan.progressiveMp4) {
        const mp4Path = `${input.sourcePath}.mp4`;
        await runFfmpeg(
          [
            ...rotationFilter,
            "-i",
            input.sourcePath,
            "-map",
            "0:v:0",
            "-map",
            "0:a:0?",
            "-vf",
            progressiveScale,
            "-c:v",
            "libx264",
            "-preset",
            "fast",
            "-crf",
            "20",
            "-pix_fmt",
            "yuv420p",
            "-movflags",
            "+faststart",
            "-c:a",
            "aac",
            "-b:a",
            "128k",
            "-map_metadata",
            "-1",
            mp4Path,
          ],
          input.limits.processingTimeoutMs
        );
        const mp4Key = derivativeKey(
          MEDIA_PIPELINE_VERSION,
          input.storageId ?? input.mediaId,
          derivativeName("mp4", "h264", "mp4")
        );
        await s3.write(mp4Key, Bun.file(mp4Path));
        input.uploadedKeys?.push(mp4Key);
        derivatives.push({
          durationMs: Math.round(probe.durationSec * 1000),
          key: mp4Key,
          kind: "mp4",
          mimeType: "video/mp4",
          pipelineVersion: MEDIA_PIPELINE_VERSION,
          sizeBytes: Bun.file(mp4Path).size,
          variant: "h264",
        });
      }

      if (plan.progressiveMp4) {
        progressiveSize = Bun.file(`${input.sourcePath}.mp4`).size;
      }
      await prisma.transaction((transaction) =>
        persistMediaDerivatives(transaction, input.mediaId, derivatives)
      );

      if (plan.hls) {
        await publishStage(initialLevels, plan.hlsLadder.length);
      }

      // AV1 + Opus is served only to clients declaring decoder support.
      // Keep the H.264/HLS result live if the optional encoder is unavailable.
      if (
        workerEnv.AV1_ENABLED &&
        probe.durationSec <= 90 &&
        !["smpte2084", "arib-std-b67"].includes(probe.video.colorTransfer ?? "")
      ) {
        const modernPath = `${input.sourcePath}-av1.webm`;
        try {
          await runFfmpeg(
            [
              ...rotationFilter,
              "-i",
              input.sourcePath,
              "-map",
              "0:v:0",
              "-map",
              "0:a:0?",
              "-vf",
              progressiveScale,
              "-c:v",
              "libsvtav1",
              "-preset",
              "8",
              "-crf",
              "24",
              "-svtav1-params",
              "lp=2",
              "-pix_fmt",
              "yuv420p",
              "-c:a",
              "libopus",
              "-b:a",
              "128k",
              "-map_metadata",
              "-1",
              modernPath,
            ],
            input.limits.processingTimeoutMs
          );
          const sizeBytes = Bun.file(modernPath).size;
          if (sizeBytes > 0 && sizeBytes < progressiveSize) {
            const key = derivativeKey(
              MEDIA_PIPELINE_VERSION,
              input.storageId ?? input.mediaId,
              "webm-av1.webm"
            );
            await s3.write(key, Bun.file(modernPath));
            input.uploadedKeys?.push(key);
            await prisma.transaction((transaction) =>
              persistMediaDerivatives(transaction, input.mediaId, [
                {
                  durationMs: Math.round(probe.durationSec * 1000),
                  key,
                  kind: "webm",
                  mimeType: "video/webm",
                  pipelineVersion: MEDIA_PIPELINE_VERSION,
                  sizeBytes,
                  variant: "av1",
                },
              ])
            );
          }
        } catch (error) {
          mediaLogger.warn(
            { error: String(error), mediaId: input.mediaId },
            "optional AV1 encode failed; compatible video remains available"
          );
        }
      }

      const existing = await prisma.orm.public.PostMedia.select("techMetadata")
        .where({ id: input.mediaId })
        .first();
      const baseTech =
        existing?.techMetadata &&
        typeof existing.techMetadata === "object" &&
        !Array.isArray(existing.techMetadata)
          ? (existing.techMetadata as Record<string, unknown>)
          : {};

      const computedVideoPhash =
        (await computePosterHash(
          input.sourcePath,
          probe,
          posterPath,
          posterSeek
        ).catch(() => null)) || null;

      await prisma.orm.public.PostMedia.where({
        id: input.mediaId,
      }).updateFirst({
        blurDataUrl,
        hasHls: plan.hls,
        height: probe.video.height,
        phash: computedVideoPhash,
        techMetadata: {
          ...baseTech,
          aspectRatio: Number(
            (probe.video.width / probe.video.height).toFixed(4)
          ),
          ...(probe.audio ? { audio: probe.audio } : {}),
          bitrateKbps: probe.formatBitrateKbps,
          ...(probe.video.colorSpace
            ? { colorSpace: probe.video.colorSpace }
            : {}),
          ...(probe.video.colorTransfer
            ? { colorTransfer: probe.video.colorTransfer }
            : {}),
          durationSec: probe.durationSec,
          fps: probe.video.fps,
          frameRateMode: probe.video.frameRateMode,
          hdr: probe.video.colorTransfer === "smpte2084",
          pixelFormat: probe.video.pixelFormat,
          ...(probe.video.rotation ? { rotation: probe.video.rotation } : {}),
          videoBitrateKbps: probe.video.bitrateKbps,
          videoCodec: probe.video.codec,
        },
        width: probe.video.width,
      });

      if (computedVideoPhash) {
        try {
          const mediaOwner = await prisma.orm.public.PostMedia.select("userId")
            .where({ id: input.mediaId })
            .first();
          const { attributeReshare } =
            await import("../../pipeline/watermark/reshare");
          await attributeReshare(
            input.mediaId,
            computedVideoPhash,
            mediaOwner?.userId ?? null
          );
        } catch (error) {
          mediaLogger.warn(
            { error: String(error), mediaId: input.mediaId },
            "re-share attribution failed"
          );
        }
      }

      mediaLogger.info(
        { derivatives: derivatives.length, mediaId: input.mediaId },
        "video derivatives generated"
      );

      // The remuxed source was a temp file; the original remains for the
      // worker's retention window.
      if (input.sourcePath.endsWith("-remuxed.mp4")) {
        try {
          await Bun.file(input.sourcePath).delete();
        } catch {
          // Temp cleanup is best-effort.
        }
      }
    },
    { "media.id": input.mediaId }
  );
}

interface PrismaDerivativeInsert {
  // Source duration, carried on every derivative so the serving route can
  // synthesize a full-length fallback cue from any row it happens to read.
  durationMs?: number;
  kind: string;
  key: string;
  mimeType: string;
  pipelineVersion: string;
  sizeBytes?: number;
  variant: string;
}

async function computePosterHash(
  sourcePath: string,
  probe: ProbeResult,
  posterPath?: string,
  posterSeek?: number
): Promise<string> {
  // Prefer the actual poster bytes the serving route will hand out; fall back
  // to a source frame only if the poster temp file is unavailable.
  const hashSource = posterPath ?? sourcePath;
  const seek =
    posterPath === undefined ? Math.max(0, probe.durationSec * 0.25) : 0;
  void posterSeek;
  const pixels = await extractGrayPixels(hashSource, seek, 9, 8, 30_000).catch(
    () => null
  );
  if (!pixels) {
    return "";
  }
  let hash = 0n;
  for (let y = 0; y < 8; y += 1) {
    for (let x = 0; x < 8; x += 1) {
      if (pixels[y * 9 + x] > pixels[y * 9 + x + 1]) {
        hash |= 1n << BigInt(y * 8 + x);
      }
    }
  }
  return hash.toString(16).padStart(16, "0");
}

// Samples up to five timestamps and picks the one with highest luminance
// spread; flat/black openings lose to contentful frames.
async function pickPosterTimestamp(
  sourcePath: string,
  probe: ProbeResult
): Promise<number> {
  if (probe.durationSec <= 1) {
    return 0;
  }
  const candidates = [0.1, 0.25, 0.5, 0.75]
    .map((fraction) =>
      Math.min(probe.durationSec - 0.5, probe.durationSec * fraction)
    )
    .filter((t) => t >= 0);

  let bestTimestamp = 0;
  let bestScore = -1;
  for (const timestamp of candidates.length > 0 ? candidates : [0]) {
    try {
      const pixels = await extractGrayPixels(
        sourcePath,
        timestamp,
        16,
        9,
        15_000
      );
      let min = 255;
      let max = 0;
      let sum = 0;
      for (const value of pixels) {
        min = Math.min(min, value);
        max = Math.max(max, value);
        sum += value;
      }
      const mean = sum / pixels.length;
      const score = (max - min) * 0.6 + mean * 0.4;
      if (score > bestScore) {
        bestScore = score;
        bestTimestamp = timestamp;
      }
    } catch {
      continue;
    }
  }
  return Number(bestTimestamp.toFixed(2));
}
