import { expect, mock, test } from "bun:test";

import {
  prisma,
  redis,
  retrieveSemanticCandidates,
  semanticBuckets,
} from "@asm/db";

import { createAnalysisFixture } from "../../test-support/analysis-fixture";

const vector = Array.from({ length: 384 }, () => 0.0625);
const { workerEnv } = await import("../../runtime/env");
const config = {
  EMBEDDING_ENABLED: true,
  MULTIMODAL_EMBEDDING_ENABLED: false,
  OCR_ENABLED: false,
  WHISPER_ENABLED: false,
};
for (const [key, value] of Object.entries(config)) {
  Object.defineProperty(workerEnv, key, { configurable: true, value });
}
mock.module("../../analyze/classification/classify", () => ({
  classifyMediaConcepts: () =>
    Promise.reject(new Error("Classification pending")),
}));
mock.module("../../analyze/classification/clef", () => ({
  ClefDeferredError: class extends Error {},
  prepareClefImage: () => Promise.reject(new Error("No images expected")),
}));
const embed = mock(() => Promise.resolve(vector));
mock.module("../../analyze/embedding/embedding", () => ({
  embeddingModelId: () => "test:v1",
  generateTextEmbedding: embed,
  normalizeVector: (values: number[]) => values,
}));

test("media analysis persists and indexes an independent embedding while classification is pending", async () => {
  const userId = crypto.randomUUID();
  await prisma.orm.public.Users.create({
    displayName: "Analysis author",
    email: `${userId}@example.test`,
    id: userId,
    username: userId,
  });
  const post = await prisma.orm.public.Posts.create({
    content: "Music discussion",
    userId,
  });
  const fixture = await createAnalysisFixture("AUDIO", {
    postId: post.id,
    userId,
  });
  const { processMediaAnalyze } = await import("./analyze");
  try {
    const job = { mediaId: fixture.id };
    await expect(processMediaAnalyze(job)).rejects.toThrow(
      "Classification pending"
    );
    const persisted = await prisma.orm.public.Posts.first({ id: post.id });
    expect(persisted).toMatchObject({
      embedding: vector,
      embeddingModel: "test:v1",
    });
    expect(persisted?.embeddingFingerprint).toBeTruthy();
    expect(await retrieveSemanticCandidates("test:v1", vector)).toContain(
      post.id
    );
    const pending = await fixture.read();
    expect(pending.status).toBe("READY");
    expect(pending.metadata).not.toHaveProperty(
      "semanticClassificationVersion"
    );
    await expect(processMediaAnalyze(job)).rejects.toThrow(
      "Classification pending"
    );
    expect(embed).toHaveBeenCalledTimes(1);
  } finally {
    await Promise.all(
      semanticBuckets("test:v1", vector).map((bucket) =>
        redis.zrem(bucket, post.id)
      )
    );
    await redis.del(`rec:semantic:membership:${post.id}`);
    await fixture.clean();
    await prisma.orm.public.Posts.where({ id: post.id }).deleteAndCount();
    await prisma.orm.public.Users.where({ id: userId }).deleteAndCount();
  }
});
