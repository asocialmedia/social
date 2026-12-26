import { expect, mock, test } from "bun:test";

import { prisma } from "@asm/db";
import sharp from "sharp";

import { createAnalysisFixture } from "../../test-support/analysis-fixture";
import { withStorageRequests } from "../../test-support/object-storage";

let ocrAttempts = 0;
let ocrText = "Music festival";
let classificationAttempts = 0;
const classificationInputs: { ocrText?: string | null }[] = [];
const { workerEnv } = await import("../../runtime/env");
const config = {
  EMBEDDING_ENABLED: false,
  MULTIMODAL_EMBEDDING_ENABLED: false,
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
    if (ocrAttempts === 1) {
      return Promise.reject(new Error("Cloud Vision quota exhausted"));
    }
    return Promise.resolve({ modelVersion: "vision:test", text: ocrText });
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
      tags: ["music"],
    });
  },
}));

test("OCR retries missing text, preserves labels and reuses completed results", async () => {
  const fixture = await createAnalysisFixture("IMAGE", {
    techMetadata: { codec: "png" },
  });
  const png = await sharp({
    create: { background: "red", channels: 3, height: 8, width: 8 },
  })
    .png()
    .toBuffer();
  await fixture.put(png);
  const { processMediaAnalyze } = await import("./analyze");
  let downloads = 0;
  try {
    await withStorageRequests(
      (request) => {
        if (request.method === "GET") {
          downloads += 1;
        }
        return Promise.resolve();
      },
      async () => {
        const job = { mediaId: fixture.id };
        await expect(processMediaAnalyze(job)).rejects.toThrow(
          "Cloud Vision quota exhausted"
        );
        const pending = await fixture.read();
        expect(pending.semanticTags).toEqual(["music"]);
        expect(pending.status).toBe("READY");
        expect(pending.stages.ocr).toBeUndefined();
        await processMediaAnalyze(job);
        const completed = await fixture.read();
        expect(completed.ocrText).toBe("Music festival");
        expect(completed.stages.ocr).toMatchObject({
          model: "vision:test",
          status: "completed",
          version: 1,
        });
        expect(classificationInputs[1]?.ocrText).toBe("Music festival");
        await processMediaAnalyze(job);
        expect(ocrAttempts).toBe(2);
        expect(downloads).toBe(2);
        expect(classificationAttempts).toBe(2);
        expect(completed.metadata.codec).toBe("png");

        const analysisStages = Object.fromEntries(
          Object.entries(completed.stages).filter(
            ([name]) => name !== "ocr" && !name.startsWith("ocrFrame-")
          )
        );
        await prisma.orm.public.PostMedia.where({ id: fixture.id }).updateFirst(
          {
            ocrText: null,
            techMetadata: { ...completed.metadata, analysisStages },
          }
        );
        ocrText = "";
        await processMediaAnalyze(job);
        await processMediaAnalyze(job);
        expect(ocrAttempts).toBe(3);
        const empty = await fixture.read();
        expect(empty.stages.ocr).toMatchObject({
          model: "vision:test",
          status: "completed",
          version: 1,
        });
        await prisma.orm.public.PostMedia.where({ id: fixture.id }).updateFirst(
          {
            techMetadata: {
              ...empty.metadata,
              analysisStages: {
                ...empty.stages,
                ocr: {
                  model: "ppocrv4-onnx-v1",
                  status: "completed",
                  version: 1,
                },
              },
            },
          }
        );
        await processMediaAnalyze(job);
        expect(ocrAttempts).toBe(3);
      }
    );
  } finally {
    await fixture.clean();
  }
}, 30_000);

test("timed chat assets never start content enrichment or read object storage", async () => {
  const fixture = await createAnalysisFixture("IMAGE", {
    messageLifecycleProtected: true,
  });
  const { processMediaAnalyze } = await import("./analyze");
  const before = { classificationAttempts, ocrAttempts };
  let requests = 0;
  try {
    const result = await withStorageRequests(
      () => {
        requests += 1;
        return Promise.resolve();
      },
      () => processMediaAnalyze({ mediaId: fixture.id })
    );
    expect(result).toEqual({ outcome: "skipped" });
    expect({ classificationAttempts, ocrAttempts }).toEqual(before);
    expect(requests).toBe(0);
  } finally {
    await fixture.clean();
  }
});
