import { expect, mock, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { prisma } from "@asm/db";
import sharp from "sharp";

import { runFfmpeg } from "../../pipeline/transcode/ffmpeg";
import { createAnalysisFixture } from "../../test-support/analysis-fixture";
import { withStorageRequests } from "../../test-support/object-storage";

let ocrAttempts = 0;
let classificationAttempts = 0;
let classificationTags = ["music"];
const classificationInputs: { ocrText?: string | null }[] = [];
const { workerEnv } = await import("../../runtime/env");
const config = {
  EMBEDDING_ENABLED: false,
  MULTIMODAL_EMBEDDING_ENABLED: false,
  OCR_ENABLED: true,
  VIDEO_OCR_FRAMES: 2,
  WHISPER_ENABLED: false,
};
for (const [key, value] of Object.entries(config)) {
  Object.defineProperty(workerEnv, key, { configurable: true, value });
}
mock.module("../../analyze/classification/clef", () => ({
  ClefDeferredError: class extends Error {},
  prepareClefImage: () => Promise.resolve(Buffer.alloc(0)),
}));
mock.module("../../analyze/embedding/embedding", () => ({
  embeddingModelId: () => "test:v1",
  generateTextEmbedding: () => Promise.resolve([]),
  normalizeVector: (vector: number[]) => vector,
}));
mock.module("../../analyze/extraction/ocr", () => ({
  extractImageText: () => {
    ocrAttempts += 1;
    if (ocrAttempts === 2) {
      return Promise.reject(new Error("Cloud Vision quota exhausted"));
    }
    return Promise.resolve({
      modelVersion: "vision:test",
      text: ocrAttempts === 1 ? "Poster text" : "Scene text",
    });
  },
}));
mock.module("../../analyze/extraction/transcribe", () => ({
  transcribeMediaAudio: () => Promise.resolve(null),
}));
mock.module("../../analyze/classification/classify", () => ({
  classifyMediaConcepts: (input: { ocrText?: string | null }) => {
    classificationInputs.push(input);
    classificationAttempts += 1;
    return Promise.resolve({
      safety: { explicit: false },
      semantics: { model: "test" },
      tags: classificationTags,
    });
  },
}));

test("video OCR resumes after a partial quota failure without paying for the completed frame again", async () => {
  const fixture = await createAnalysisFixture("VIDEO");
  const folder = await mkdtemp(path.join(tmpdir(), "asm-ocr-recovery-"));
  const poster = `${fixture.key}-poster`;
  const png = await sharp({
    create: { background: "red", channels: 3, height: 128, width: 128 },
  })
    .png()
    .toBuffer();
  try {
    const video = path.join(folder, "scene.mp4");
    await runFfmpeg(
      [
        "-f",
        "lavfi",
        "-i",
        "color=c=blue:s=128x128:r=10:d=2",
        "-c:v",
        "libx264",
        "-threads",
        "1",
        "-y",
        video,
      ],
      15_000
    );
    await fixture.put(Bun.file(video));
    await fixture.put(png, poster);
    await prisma.orm.public.PostMediaDerivatives.create({
      key: poster,
      kind: "poster",
      mediaId: fixture.id,
      mimeType: "image/png",
      pipelineVersion: "fixture",
    });
    const { processMediaAnalyze } = await import("./analyze");
    const job = { mediaId: fixture.id };
    let downloads = 0;
    await withStorageRequests(
      (request) => {
        if (request.method === "GET") {
          downloads += 1;
        }
        return Promise.resolve();
      },
      async () => {
        await expect(processMediaAnalyze(job)).rejects.toThrow(
          "Cloud Vision quota exhausted"
        );
        const pending = await fixture.read();
        expect(ocrAttempts).toBe(2);
        expect(
          Object.keys(pending.stages).filter((key) =>
            key.startsWith("ocrFrame-")
          )
        ).toHaveLength(1);
        expect(pending.stages.ocr).toBeUndefined();
        expect(pending.status).toBe("READY");
        await processMediaAnalyze(job);
        const completed = await fixture.read();
        expect(ocrAttempts).toBe(3);
        expect(completed.ocrText).toBe("Poster text\nScene text");
        expect(completed.stages.ocr).toMatchObject({ status: "completed" });
        expect(classificationInputs.at(-1)?.ocrText).toBe(
          "Poster text\nScene text"
        );
        await processMediaAnalyze(job);
        expect(ocrAttempts).toBe(3);
        expect(classificationAttempts).toBe(2);
        expect(downloads).toBe(4);

        const stagesWithoutOcr = Object.fromEntries(
          Object.entries(completed.stages).filter(([key]) => key !== "ocr")
        );
        await prisma.orm.public.PostMedia.where({ id: fixture.id }).updateFirst(
          {
            ocrText: null,
            techMetadata: {
              ...completed.metadata,
              analysisStages: stagesWithoutOcr,
              semanticClassificationVersion: "old",
            },
          }
        );
        await fixture.put("corrupt video source");
        expect(await processMediaAnalyze(job)).toEqual({ outcome: "analyzed" });
        const fallback = await fixture.read();
        expect(fallback.ocrText).toBe("Poster text");
        expect(fallback.status).toBe("READY");
        classificationTags = [];
        await prisma.orm.public.PostMedia.where({ id: fixture.id }).updateFirst(
          {
            techMetadata: {
              ...fallback.metadata,
              semanticClassificationVersion: "old",
            },
          }
        );
        await processMediaAnalyze({ ...job, semanticRefresh: true });
        const refreshed = await fixture.read();
        expect(refreshed.semanticTags).toEqual([]);

        await prisma.orm.public.PostMedia.where({ id: fixture.id }).updateFirst(
          {
            _type: "IMAGE",
            techMetadata: {
              ...refreshed.metadata,
              semanticClassificationVersion: "old",
            },
          }
        );
        await fixture.put("corrupt image bytes", poster);
        await expect(
          processMediaAnalyze({ ...job, semanticRefresh: true })
        ).rejects.toMatchObject({ name: "UnrecoverableError" });
        const corrupt = await fixture.read();
        expect(corrupt.stages.raster).toMatchObject({ status: "unavailable" });
        const beforeRetry = downloads;
        expect(
          await processMediaAnalyze({ ...job, semanticRefresh: true })
        ).toEqual({ outcome: "skipped" });
        expect(downloads).toBe(beforeRetry);
        expect(corrupt.status).toBe("READY");
        const newKey = `${fixture.key}-new`;
        await prisma.orm.public.PostMedia.where({ id: fixture.id }).updateFirst(
          {
            publishedKey: newKey,
          }
        );
        const beforeStorageFailure = Date.now();
        await expect(processMediaAnalyze(job)).rejects.toMatchObject({
          name: "AnalysisSourceDeferredError",
        });
        const unavailable = await fixture.read();
        expect(unavailable.stages.raster).toMatchObject({
          reason: "source-read-unavailable",
          status: "unavailable",
        });
        const afterStorageFailure = downloads;
        expect(await processMediaAnalyze(job)).toEqual({ outcome: "skipped" });
        expect(downloads).toBe(afterStorageFailure);
        expect(unavailable.status).toBe("READY");
        const checkpoint = unavailable.stages.raster as { retryAt: number };
        expect(checkpoint.retryAt).toBeGreaterThanOrEqual(
          beforeStorageFailure + 3_600_000
        );
        expect(checkpoint.retryAt).toBeLessThanOrEqual(Date.now() + 3_600_000);
        await fixture.put(png, newKey);
        const realNow = Date.now;
        try {
          Date.now = () => checkpoint.retryAt + 1;
          expect(await processMediaAnalyze(job)).toEqual({
            outcome: "analyzed",
          });
          expect(downloads).toBeGreaterThan(afterStorageFailure);
        } finally {
          Date.now = realNow;
        }
      }
    );
  } finally {
    await fixture.clean();
    await rm(folder, { force: true, recursive: true });
  }
}, 30_000);
