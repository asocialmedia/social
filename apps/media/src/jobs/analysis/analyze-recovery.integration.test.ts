import { expect, mock, test } from "bun:test";

import { createAnalysisFixture } from "../../test-support/analysis-fixture";
import { withStorageRequests } from "../../test-support/object-storage";

let transcriptions = 0;
let classificationAttempts = 0;
const classificationInputs: { transcript?: string | null }[] = [];
const { workerEnv } = await import("../../runtime/env");
const config = {
  EMBEDDING_ENABLED: false,
  GEMINI_API_KEY: "test-key-no-network",
  MULTIMODAL_EMBEDDING_ENABLED: false,
  WHISPER_ENABLED: true,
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
  extractImageText: () => Promise.resolve(null),
}));
mock.module("../../analyze/extraction/transcribe", () => ({
  transcribeMediaAudio: () => {
    transcriptions += 1;
    return Promise.resolve({
      captionsKey: null,
      status: "completed",
      transcript: "An interview about music",
    });
  },
}));
mock.module("../../analyze/classification/classify", () => ({
  classifyMediaConcepts: (input: { transcript?: string | null }) => {
    classificationInputs.push(input);
    classificationAttempts += 1;
    if (classificationAttempts === 1) {
      return Promise.reject(new Error("provider quota exhausted"));
    }
    return Promise.resolve({
      safety: { explicit: false },
      semantics: { model: "test" },
      tags: ["music"],
    });
  },
}));

test("audio without a cover checkpoints transcription before classification fails and reuses it on retry", async () => {
  const fixture = await createAnalysisFixture("AUDIO", {
    techMetadata: { codec: "mp3" },
  });
  await fixture.put("fixture bytes for the transcription provider");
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
        await expect(
          processMediaAnalyze({ mediaId: fixture.id })
        ).rejects.toThrow("provider quota exhausted");
        const checkpointed = await fixture.read();
        expect(checkpointed.transcript).toBe("An interview about music");
        expect(checkpointed.stages.transcription).toMatchObject({
          status: "completed",
          version: 1,
        });
        expect(await processMediaAnalyze({ mediaId: fixture.id })).toEqual({
          outcome: "analyzed",
        });
        expect(transcriptions).toBe(1);
        expect(downloads).toBe(1);
        expect(classificationInputs[1]?.transcript).toBe(
          "An interview about music"
        );
        const labeled = await fixture.read();
        expect(labeled.semanticTags).toEqual(["music"]);
        expect(labeled.metadata.codec).toBe("mp3");
        await processMediaAnalyze({ mediaId: fixture.id });
        expect(classificationAttempts).toBe(2);
      }
    );
  } finally {
    await fixture.clean();
  }
}, 30_000);
