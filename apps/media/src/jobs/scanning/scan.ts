// Stage 1 of the media pipeline: security scanning. The original upload is
// untrusted; this stage hashes it, verifies its content against its claimed
// type, enforces resource limits, and runs antivirus. Only scanned, verified
// bytes are promoted out of quarantine.

import { and, enqueueMediaProcess, prisma, toPrismaDateTime } from "@asm/db";
import {
  MEDIA_ENCODER_VERSION,
  MEDIA_PIPELINE_VERSION,
  hashUserId as hashUserIdForProvenance,
  isAvMetadataStripContainer,
  isStampableForC2Pa,
  publishedKey,
  readJpegExifOrientation,
  sanitizeExtension,
  stripImageMetadata,
  verifyDeclaredMatchesContent,
} from "@asm/media";
import type { MediaScanJobData } from "@asm/media";
import sharp from "sharp";

import { mediaLogger, withSpan } from "../../observability/log";
import { recordMediaMetric } from "../../observability/metrics";
import { inspectAssetProvenance } from "../../pipeline/provenance/reader";
import { maySignMedia } from "../../pipeline/provenance/signing-policy";
import { stampAiGenerated } from "../../pipeline/provenance/stamp";
import { stripAvContainerMetadata } from "../../pipeline/scan/av-strip";
import {
  parseResponse,
  scanStream,
  ClamAvSizeLimitError,
  ClamAvUnavailableError,
} from "../../pipeline/scan/clamav";
import {
  ingestBinary,
  ingestObject,
  IngestSizeMismatchError,
} from "../../pipeline/scan/ingest";
import { withTimeout } from "../../pipeline/transcode/ffmpeg";
import { resolveWorkerMediaLimits, workerEnv } from "../../runtime/env";
import { getS3 } from "../../storage/s3";

const SCAN_LIMITS = resolveWorkerMediaLimits();

export interface ScanOutcome {
  detail?: string;
  outcome: "published" | "rejected" | "skipped";
}

type RejectionReasonCode =
  | "CORRUPT"
  | "MALWARE"
  | "MIME_MISMATCH"
  | "TOO_LARGE"
  | "UNSUPPORTED_TYPE";

// Static raster formats whose metadata containers (EXIF GPS, XMP, IPTC,
// PNG text) get structurally stripped before publication. Animated sources
// and everything else publish their scanned bytes untouched.
const METADATA_STRIPABLE_MIMES: ReadonlySet<string> = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
]);

// Families that carry EXIF/XMP but have no lossless structural stripper:
// encode lossless WebP without the source metadata. The exact upload stays
// private for recovery and future processing.
const REENCODE_STRIP_MIMES: ReadonlySet<string> = new Set([
  "image/avif",
  "image/heic",
  "image/heif",
  "image/tiff",
  "image/bmp",
  "image/x-icon",
]);

async function refundStorageQuota(
  userId: string | null,
  size: number
): Promise<void> {
  if (!userId || size <= 0) {
    return;
  }
  try {
    const { redis } = await import("@asm/db");
    await redis.decrby(`user:storage:${userId}`, size);
  } catch (error) {
    console.error("Failed to refund storage quota:", error);
  }
}

async function rejectMedia(
  mediaId: string,
  reason: RejectionReasonCode,
  failureCode: string,
  detail: string
): Promise<ScanOutcome> {
  const row = await prisma.orm.public.PostMedia.select(
    "commentId",
    "originalKey",
    "postId",
    "size",
    "userId"
  )
    .where({ id: mediaId })
    .first();
  // Quarantined rejected bytes never linger - but ONLY true quarantine
  // copies. Backfilled legacy rows point originalKey at the live serving
  // object; deleting that on a rejection would break every post using it.
  if (row?.originalKey?.startsWith("quarantine/")) {
    try {
      await getS3().delete(row.originalKey);
    } catch (error) {
      console.error(
        `Failed to delete quarantined object for ${mediaId}:`,
        error
      );
    }
  }
  if (row) {
    await refundStorageQuota(row.userId, row.size);
  }
  await prisma.orm.public.PostMedia.where({ id: mediaId }).updateAndCount({
    commentId: null,
    failureCode,
    failureDetail: { detail },
    postId: null,
    rejectedReason: reason,
    status: "REJECTED",
  });
  mediaLogger.warn({ mediaId, reason }, "media rejected during scan");
  return { detail, outcome: "rejected" };
}

export function processMediaScan(
  jobData: MediaScanJobData,
  stalledCounter = 0
): Promise<ScanOutcome> {
  const { mediaId } = jobData;
  return withSpan(
    "job.media-scan",
    async () => {
      const media = await prisma.orm.public.PostMedia.first({ id: mediaId });
      if (!media || !media.originalKey) {
        return { detail: "row or object key missing", outcome: "skipped" };
      }
      // Legacy rows migrating through the maintenance sweep are recognized by
      // their live serving key (new uploads keep key="" until publish).
      // These bytes have been served publicly for years, so verification is
      // tolerant below: a sloppy historical mimeType or size column must
      // never flip a working post's attachment into REJECTED.
      const isLegacyUnmigratedRow =
        media.pipelineVersion === null && media.key.length > 0;
      if (["DELETED", "REJECTED", "READY"].includes(media.status)) {
        return { detail: `status ${media.status}`, outcome: "skipped" };
      }

      // A live publisher has no published key until its final update. Only
      // BullMQ redelivery after a lost lock can reclaim that intermediate state.
      const recoverPublication =
        media.status === "PROCESSING" &&
        !media.publishedKey &&
        stalledCounter > 0;
      if (media.status !== "QUARANTINED" && !recoverPublication) {
        return {
          detail: `status ${media.status} not claimable`,
          outcome: "skipped",
        };
      }
      const attempt = media.attempts + 1;
      const claim = await prisma.orm.public.PostMedia.where((candidate) =>
        and(
          candidate.id.eq(mediaId),
          candidate.attempts.eq(media.attempts),
          recoverPublication
            ? and(
                candidate.publishedKey.isNull(),
                candidate.status.eq("PROCESSING")
              )
            : candidate.status.eq("QUARANTINED")
        )
      ).updateAndCount({ attempts: attempt, status: "SCANNING" });
      if (claim === 0) {
        return {
          detail: `status ${media.status} not claimable`,
          outcome: "skipped",
        };
      }

      const tempPath = `/tmp/asm-scan-${mediaId}-${crypto.randomUUID()}`;
      const strippedPath = `${tempPath}-stripped`;
      const stampedPath = `${tempPath}-c2pa`;
      const avStrippedPath = `${tempPath}-avstrip`;
      const watermarkPath = `${tempPath}-watermark`;
      let reEncodedPath: string | null = null;

      try {
        const s3 = getS3();
        const ingestStarted = performance.now();
        const source = s3.file(media.originalKey).stream();

        const host = workerEnv.CLAMAV_HOST;
        const native = ingestBinary
          ? await ingestObject({
              binary: ingestBinary,
              source,
              path: tempPath,
              limit: isLegacyUnmigratedRow
                ? Number.MAX_SAFE_INTEGER
                : media.size,
              timeoutMs: SCAN_LIMITS.scanTimeoutMs,
              scanner: host ? { host, port: workerEnv.CLAMAV_PORT } : undefined,
            })
          : null;
        // Source checkouts without a native build still require the same AV gate.
        const totalBytes = native
          ? native.bytes
          : await Bun.write(tempPath, new Response(source));

        // 2. Reality check on size before anything else. Unmigrated legacy
        // rows adopt the actual stored size instead of rejecting - the
        // bytes on storage are by definition what has been serving.
        if (totalBytes <= 0 || totalBytes !== media.size) {
          if (!isLegacyUnmigratedRow || totalBytes <= 0) {
            return await rejectMedia(
              mediaId,
              "CORRUPT",
              "size-mismatch",
              `declared ${media.size} bytes, stored ${totalBytes}`
            );
          }
          mediaLogger.warn(
            { declared: media.size, mediaId, stored: totalBytes },
            "legacy unmigrated rows size mismatch tolerated"
          );
        }

        // 3. Content-based type detection; declared MIME is untrusted.
        // Legacy (pre-pipeline) rows carry no claimedMime - their original
        // upload MIME lives in the legacy mimeType column and is the best
        // available declaration for the migration path.
        const declaredMime = media.claimedMime ?? media.mimeType ?? "";
        const headBuffer = Buffer.from(
          await Bun.file(tempPath).slice(0, 512).arrayBuffer()
        );
        const verification = verifyDeclaredMatchesContent(
          headBuffer,
          declaredMime
        );
        if (!verification.detected) {
          // Undetectable bytes are rejected even for legacy rows - fail
          // closed when the content type is unknown.
          return await rejectMedia(
            mediaId,
            "UNSUPPORTED_TYPE",
            "content-mismatch",
            verification.reason ?? "unrecognized content"
          );
        }
        if (!verification.ok) {
          // Detection succeeded but disagrees with the declaration. New
          // uploads treat that as a rejection signal; legacy rows adopt the
          // detected type instead - a sloppy historical mimeType must never
          // 404 a post attachment that has been serving for years.
          if (!isLegacyUnmigratedRow) {
            return await rejectMedia(
              mediaId,
              "MIME_MISMATCH",
              "content-mismatch",
              verification.reason ?? "declared type does not match content"
            );
          }
          mediaLogger.warn(
            {
              declaredMime,
              detectedMime: verification.detected.mime,
              mediaId,
            },
            "legacy unmigrated rows mime mismatch tolerated"
          );
        }
        const { detected } = verification;

        // 3b. Antivirus. Fail-closed when a scanner is configured but
        // unreachable: unscanned bytes never get published.
        let scanned = false;
        if (workerEnv.CLAMAV_HOST) {
          try {
            const verdict = native
              ? parseResponse(native.response)
              : await scanStream(
                  Bun.file(tempPath).stream(),
                  SCAN_LIMITS.scanTimeoutMs
                );
            scanned = true;
            if (!verdict.clean) {
              return await rejectMedia(
                mediaId,
                "MALWARE",
                "malware",
                verdict.signature ?? "signature match"
              );
            }
          } catch (error) {
            if (
              error instanceof ClamAvUnavailableError ||
              error instanceof ClamAvSizeLimitError
            ) {
              throw error;
            }
            return await rejectMedia(
              mediaId,
              "CORRUPT",
              "scan-error",
              String(error)
            );
          }
        } else if (workerEnv.REQUIRE_CLAMAV) {
          throw new ClamAvUnavailableError(
            "scanning required but CLAMAV_HOST is unset"
          );
        } else {
          mediaLogger.warn(
            { mediaId },
            "[dev] AV scanning skipped (CLAMAV_HOST unset)"
          );
        }

        void recordMediaMetric(
          "upload.ingest",
          performance.now() - ingestStarted
        );
        // 4. Provenance: classify embedded C2PA manifests for AI-generation
        // signals (generator identity, digitalSourceTypes, metadata labels).
        // Best-effort - assets without manifests are the common case and
        // inspection failures never block publication.
        const provenance = await inspectAssetProvenance(
          tempPath,
          detected.mime
        );
        if (provenance?.verdict.aiGenerated) {
          mediaLogger.info(
            {
              evidence: provenance.verdict.evidence.length,
              generators: provenance.verdict.generators,
              mediaId,
            },
            "upload classified as AI-generated"
          );
        }

        // 4b. Publish gate: promote verified bytes into the media prefix,
        // then flip SCANNING -> PROCESSING -> READY with conditional updates
        // so a concurrent mutation can never publish twice.
        const firstFlip = await prisma.orm.public.PostMedia.where((candidate) =>
          and(
            candidate.id.eq(mediaId),
            candidate.attempts.eq(attempt),
            candidate.status.eq("SCANNING")
          )
        ).updateAndCount({ status: "PROCESSING" });
        if (firstFlip === 0) {
          return { detail: "lost claim", outcome: "skipped" };
        }

        let publishedMime = detected.mime;
        let extension = sanitizeExtension(publishedMime.split("/")[1]);

        // 5. Lossless metadata strip: EXIF (GPS!), XMP, IPTC and PNG text
        // containers never leave quarantine attached to served bytes. The
        // rewrite is structural, so pixels are untouched; ICC color profiles
        // and any C2PA/JUMBF provenance chain survive. Failures retry privately.
        let publishPath = tempPath;
        let exifStripped = false;
        let capturedOrientation: number | undefined;
        // Re-encoded fallback for image families that carry EXIF/XMP but have
        // no lossless structural stripper: decode pixels and encode lossless WebP
        // (stripped by construction) so the published original never leaks GPS.
        // The private quarantine copy preserves the raw for forensics.
        const needsReEncodeStrip = REENCODE_STRIP_MIMES.has(detected.mime);
        if (METADATA_STRIPABLE_MIMES.has(detected.mime)) {
          try {
            const sourceBytes = new Uint8Array(
              await Bun.file(tempPath).arrayBuffer()
            );
            if (detected.mime === "image/jpeg" && sourceBytes.length > 4) {
              // Locate the EXIF APP1 segment so readJpegExifOrientation sees
              // the payload rather than the SOI.
              for (let pos = 2; pos + 4 < sourceBytes.length;) {
                if (sourceBytes[pos] !== 0xff) {
                  break;
                }
                const marker = sourceBytes[pos + 1] ?? 0;
                if (marker === 0xd9 || marker === 0xda) {
                  break;
                }
                if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
                  pos += 2;
                  continue;
                }
                const segLen =
                  ((sourceBytes[pos + 2] ?? 0) << 8) |
                  (sourceBytes[pos + 3] ?? 0);
                if (segLen < 2 || pos + 2 + segLen > sourceBytes.length) {
                  break;
                }
                if (marker === 0xe1) {
                  const orientation = readJpegExifOrientation(
                    sourceBytes,
                    pos + 4,
                    pos + 2 + segLen
                  );
                  if (orientation > 1) {
                    capturedOrientation = orientation;
                  }
                  break;
                }
                pos += 2 + segLen;
              }
            }
            const outcome = stripImageMetadata(sourceBytes);
            if (outcome?.stripped) {
              await Bun.write(strippedPath, outcome.bytes);
              publishPath = strippedPath;
              exifStripped = true;
            }
          } catch (error) {
            mediaLogger.warn(
              { error: String(error), mediaId },
              "metadata stripping failed; retaining private upload for retry"
            );
            throw error;
          }
        }
        if (needsReEncodeStrip) {
          try {
            const reEncodeBytes = Buffer.from(
              await Bun.file(tempPath).arrayBuffer()
            );
            // autoOrient so fallback isn't rotated; re-encode drops all
            // metadata by construction.
            const encoded = await sharp(reEncodeBytes, {
              animated: true,
              limitInputPixels: SCAN_LIMITS.maxPixelCount,
            })
              .autoOrient()
              .webp({ lossless: true })
              .toBuffer();
            reEncodedPath = `${tempPath}-reencode.webp`;
            await Bun.write(reEncodedPath, encoded);
            publishedMime = "image/webp";
            extension = "webp";
            publishPath = reEncodedPath;
            exifStripped = true;
            mediaLogger.info(
              { mediaId, mime: detected.mime },
              "re-encoded image for metadata stripping"
            );
          } catch (error) {
            mediaLogger.warn(
              { error: String(error), mediaId },
              "re-encode strip failed; image decoding error"
            );
            return await rejectMedia(
              mediaId,
              "CORRUPT",
              "image-decode-failed",
              "image decoding failed for processing"
            );
          }
        }

        // 5b. Video/audio originals: scrub EXIF-class container metadata
        // (QuickTime udta keys, MP4 ilst, ID3, XMP, GPS in phone recordings)
        // with a lossless stream-copy remux. Packets are copied untouched, so
        // there is zero quality loss and the pass is I/O-fast. The scrub runs
        // BEFORE stamping so the published object is: scrubbed original +
        // exactly one signed platform manifest. A scrub failure retries privately.
        let avStripped = false;
        if (
          (detected.family === "VIDEO" || detected.family === "AUDIO") &&
          isAvMetadataStripContainer(detected.container)
        ) {
          try {
            await stripAvContainerMetadata({
              container: detected.container,
              inputPath: tempPath,
              outputPath: avStrippedPath,
              timeoutMs: SCAN_LIMITS.scanTimeoutMs,
            });
            publishPath = avStrippedPath;
            avStripped = true;
            mediaLogger.info(
              { container: detected.container, mediaId, mime: detected.mime },
              "remuxed av original for metadata stripping"
            );
          } catch (error) {
            mediaLogger.warn(
              { error: String(error), mediaId },
              "AV metadata stripping failed; retaining private upload for retry"
            );
            throw error;
          }
        }

        // 5c. Embed an opaque asset ID without changing compressed pixels.
        // Metadata helps locate a candidate; server-side matching is authoritative.
        if (detected.mime.startsWith("image/")) {
          const watermarkStart = performance.now();
          try {
            const { watermarkImageBuffer } =
              await import("../../pipeline/watermark/image");
            const { buildWatermarkPayload } = await import("@asm/media");
            const hashedForWatermark = hashUserIdForProvenance(
              media.userId,
              workerEnv.WATERMARK_PEPPER ?? null
            );
            const payload = buildWatermarkPayload(mediaId, hashedForWatermark);
            const sourceForWatermark =
              await Bun.file(publishPath).arrayBuffer();
            const watermarked = await withTimeout(
              watermarkImageBuffer(
                Buffer.from(sourceForWatermark),
                payload,
                SCAN_LIMITS.maxPixelCount,
                provenance?.verdict.aiGenerated === true
              ),
              workerEnv.IMAGE_WATERMARK_TIMEOUT_MS,
              "image watermark timed out"
            );
            if (watermarked) {
              await Bun.write(watermarkPath, watermarked);
              publishPath = watermarkPath;
              const watermarkMs = Math.round(
                performance.now() - watermarkStart
              );
              if (watermarkMs > 150) {
                mediaLogger.warn(
                  { mediaId, watermarkMs },
                  "slow image watermark"
                );
              }
            }
          } catch (error) {
            mediaLogger.warn(
              { error: String(error), mediaId },
              "image watermark failed; publishing without watermark"
            );
          }
        }

        // 6. Stamp platform provenance into every stampable asset (not just AI).
        // AI detection remains additive: an AI-flagged upload gets the extra
        // "AI Generated" assertion inside the same manifest, and the DB flag
        // stays authoritative. The stripped/watermarked file is the only
        // metadata added back.
        //
        // One uploader lookup serves the stamp variants and the DB write
        // below: displayName + username are the human-readable attribution
        // embedded into every stamped manifest and snapshotted on the row.
        const uploaderRecord = media.userId
          ? await prisma.orm.public.Users.select("displayName", "username")
              .where({ id: media.userId })
              .first()
          : null;
        const uploaderDisplayName = uploaderRecord?.displayName ?? null;
        const uploaderUsername = uploaderRecord?.username ?? null;
        let stamped = false;
        let stampKind: "ai" | "platform" | null = null;
        if (
          workerEnv.C2PA_STAMP_ENABLED &&
          maySignMedia(media) &&
          isStampableForC2Pa(publishedMime)
        ) {
          // Remuxing can strip the signed manifest. Read the ingredient from
          // the scanned original and sign only the sanitized output.
          const original = provenance?.verdict.c2paPresent
            ? { path: tempPath, mimeType: detected.mime }
            : undefined;
          const hashedUploaderId = hashUserIdForProvenance(
            media.userId,
            workerEnv.WATERMARK_PEPPER ?? null
          );
          try {
            if (provenance?.verdict.aiGenerated) {
              stamped = await withTimeout(
                stampAiGenerated(publishPath, stampedPath, {
                  detectionReason:
                    provenance.verdict.evidence[0]?.detail ?? "ai",
                  hashedUploaderId,
                  mediaId,
                  mime: publishedMime,
                  original,
                  uploaderDisplayName,
                  uploaderUsername,
                }),
                workerEnv.C2PA_STAMP_TIMEOUT_MS,
                "C2PA AI stamping timed out"
              );
              if (stamped) {
                publishPath = stampedPath;
                stampKind = "ai";
              }
            }
            if (!stamped) {
              const { stampPlatformProvenance } =
                await import("../../pipeline/provenance/stamp-platform");
              stamped = await withTimeout(
                stampPlatformProvenance(publishPath, stampedPath, {
                  hashedUploaderId,
                  mediaId,
                  mime: publishedMime,
                  original,
                  uploaderDisplayName,
                  uploaderUsername,
                }),
                workerEnv.C2PA_STAMP_TIMEOUT_MS,
                "C2PA platform stamping timed out"
              );
              if (stamped) {
                publishPath = stampedPath;
                stampKind = "platform";
              }
            }
          } catch (error) {
            mediaLogger.warn(
              { error: String(error), mediaId },
              "C2PA stamping failed; publishing unstamped"
            );
          }
        }
        if (stamped) {
          mediaLogger.info(
            { stampKind, mime: publishedMime },
            "C2PA manifest signed"
          );
        }

        // 7. Hash the exact bytes being published (post strip/stamp) so the
        // stored digest and content-hashed key describe the served object,
        // then promote it out of quarantine.
        const publishHasher = new Bun.CryptoHasher("sha256");
        for await (const chunk of Bun.file(publishPath).stream()) {
          publishHasher.update(chunk);
        }
        const sha256 = publishHasher.digest("hex");

        const targetKey = publishedKey(media.id, extension, sha256);

        // Platform-level metadata is attached to the DB record here, at the
        // moment verified bytes leave quarantine - never embedded into the
        // binary, which any downstream re-upload could strip. The database
        // row is the authoritative provenance source. The duplicate lookup
        // is a detection signal only (same SHA-256 = byte-identical upload);
        // it says nothing about ownership.
        const existingDuplicate = await prisma.orm.public.PostMedia.select("id")
          .where((candidate) =>
            and(
              candidate.id.neq(mediaId),
              candidate.publishedKey.isNotNull(),
              candidate.sha256.eq(sha256)
            )
          )
          .first();

        await s3.write(targetKey, Bun.file(publishPath));

        const secondFlip = await prisma.orm.public.PostMedia.where(
          (candidate) =>
            and(
              candidate.id.eq(mediaId),
              candidate.attempts.eq(attempt),
              candidate.status.eq("PROCESSING")
            )
        ).updateAndCount({
          aiGenerated: provenance ? provenance.verdict.aiGenerated : null,
          aiProvenance: provenance
            ? {
                aiGenerated: provenance.verdict.aiGenerated,
                c2paPresent: provenance.verdict.c2paPresent,
                detectedAt: new Date().toISOString(),
                evidence: provenance.verdict.evidence.map((item) => ({
                  detail: item.detail,
                  kind: item.kind,
                  source: item.source,
                })),
                generators: [...provenance.verdict.generators],
                stamped,
              }
            : null,
          detectedMime: publishedMime,
          duplicateOf: existingDuplicate?.id ?? null,
          encoderVersion: MEDIA_ENCODER_VERSION,
          exifStripped: exifStripped || avStripped,
          ...(media.failureCode === "scan-failed"
            ? { failureCode: null, failureDetail: null }
            : {}),
          pipelineVersion: MEDIA_PIPELINE_VERSION,
          platform: "asocialmedia.cc",
          processedAt: toPrismaDateTime(new Date()),
          publishedKey: targetKey,
          sha256,
          size: totalBytes,
          status: "READY",
          techMetadata: {
            ...(provenance?.sourceMediaId
              ? { sourceMediaId: provenance.sourceMediaId }
              : {}),
            avScanned: scanned,
            container: detected.container,
            family: detected.family,
            sourceMime: detected.mime,
            ...(capturedOrientation
              ? { orientation: capturedOrientation }
              : {}),
            ...(provenance
              ? {
                  c2pa: {
                    claimGenerator: provenance.claimGenerator,
                    generators: provenance.verdict.generators,
                    manifestCount: provenance.verdict.c2paPresent ? 1 : 0,
                  },
                }
              : {}),
          },
          uploaderDisplayName,
          uploaderUsername,
        });

        if (secondFlip === 0) {
          // A replacement attempt may be publishing the same content-addressed key.
          const current = await prisma.orm.public.PostMedia.select("attempts")
            .where({ id: mediaId })
            .first();
          if (!current || current.attempts === attempt) {
            await s3.delete(targetKey);
          }
          return { outcome: "skipped" };
        }
        if (secondFlip > 0) {
          void recordMediaMetric(
            "upload.playable",
            Date.now() - new Date(String(media.createdAt)).getTime()
          );
          // Dual-write legacy columns so today's serving route renders this
          // media immediately; variant serving supersedes in phase 2 without
          // touching this contract.
          await prisma.orm.public.PostMedia.where({ id: mediaId }).updateFirst({
            key: targetKey,
            mimeType: detected.mime,
            url: `${workerEnv.ASMOB_ENDPOINT}/${workerEnv.ASMOB_BUCKET}/${targetKey}`,
          });
        }

        // Derivative generation follows publication asynchronously; the row
        // is already READY and servable at this point. The enqueue is
        // awaited (not fire-and-forget): a Redis blip here used to strand
        // freshly published rows with zero derivatives forever, because no
        // later stage ever retried it. Failure after publish must not
        // re-enter the catch below (the row is READY, rethrowing would only
        // burn three doomed scan retries) - the daily derived-heal sweep is
        // the durable net for this window.
        try {
          await enqueueMediaProcess(mediaId);
        } catch (error: unknown) {
          mediaLogger.error(
            { error: String(error), mediaId },
            "process enqueue failed; deferring to derived-heal sweep"
          );
        }

        // Exact uploaded bytes stay private for future recovery and encoding.
        // Time-limited retention is available only when preservation is disabled.
        const retentionDays = SCAN_LIMITS.originalRetentionDays;
        if (workerEnv.PRESERVE_ORIGINALS || retentionDays > 0) {
          mediaLogger.info(
            {
              bytes: totalBytes,
              days: retentionDays,
              mediaId,
              retainedKey: media.originalKey,
            },
            "private uploaded original retained"
          );
        } else {
          await s3.delete(media.originalKey).catch(() => null);
        }

        mediaLogger.info(
          { bytes: totalBytes, mediaId, mime: detected.mime },
          "media published after scan"
        );
        return { outcome: "published" };
      } catch (error) {
        if (error instanceof ClamAvSizeLimitError) {
          return await rejectMedia(
            mediaId,
            "TOO_LARGE",
            "av-size-limit",
            "file exceeds the antivirus scanner's size limit"
          );
        }
        if (error instanceof IngestSizeMismatchError) {
          return await rejectMedia(
            mediaId,
            "CORRUPT",
            "size-mismatch",
            error.message
          );
        }
        // Infra failures stay retryable: release the claim back to
        // QUARANTINED so BullMQ's next attempt re-scans cleanly. Terminal
        // failure marking happens in the worker's failed handler once BullMQ
        // exhausts attempts.
        await prisma.orm.public.PostMedia.where((candidate) =>
          and(
            candidate.id.eq(mediaId),
            candidate.attempts.eq(attempt),
            candidate.status.in(["SCANNING", "PROCESSING"]),
            candidate.publishedKey.isNull()
          )
        ).updateAndCount({
          failureCode: "scan-failed",
          failureDetail: { message: String(error) },
          status: "QUARANTINED",
        });
        throw error;
      } finally {
        await Bun.$`rm -f ${tempPath} ${watermarkPath} ${strippedPath} ${stampedPath} ${avStrippedPath} ${reEncodedPath ?? ""}`
          .quiet()
          .catch(() => null);
      }
    },
    { "media.id": mediaId }
  );
}
