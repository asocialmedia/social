import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import {
  cacheRedis,
  closePrisma,
  promotionDecisionKey,
  prisma,
  recordPromotionObservations,
  redis,
  retrieveSemanticCandidates,
  semanticBuckets,
} from "@asm/db";

if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error("Run post analysis tests with bun run test --integration.");
}

const model = "google:gemini-embedding-2:384:v2";
const vector = Array.from({ length: 384 }, () => 0.0625);
const content = "Illustrated adult content";
let userId: string;
let postId: string;
let explicit = true;
let classificationFailure = false;
let embeddingFailure = false;
let editDuringInference = false;
const markerKey = () => `media:clef:post:${postId}`;
const lockKey = () => `lock:post-aggregate:${postId}`;
const probabilities = {
  commercial: 0.98,
  solicitation: 0.9,
  editorial: 0.01,
  creative: 0.01,
};
const classify = mock(() => {
  if (classificationFailure) {
    throw new Error("Clef disabled; classification pending");
  }
  return { tags: ["anime"], probabilities };
});
const generateEmbedding = mock(async () => {
  if (editDuringInference) {
    await prisma.orm.public.Posts.where({ id: postId }).updateFirst({
      content: "Revised while inference ran",
    });
  }
  if (embeddingFailure) {
    throw new Error("Gemini budget pending");
  }
  return vector;
});

mock.module("../../runtime/env", () => ({
  workerEnv: { CLASSIFY_ENABLED: true, EMBEDDING_ENABLED: true },
}));
mock.module("../../analyze/embedding/embedding", () => ({
  embeddingModelId: () => model,
  generateTextEmbedding: generateEmbedding,
}));
mock.module("../../analyze/classification/clef", () => ({
  CLEF_POLICY_VERSION: "clef-flash-v2",
  ClefDeferredError: class extends Error {},
  clefSafetyVerdict: () => ({ explicit }),
  evaluateClef: classify,
}));

const { processPostAnalyze, postAnalysisFingerprint, retryPromotionWrites } =
  await import("./analyze-post");
const analyze = () => processPostAnalyze({ postId });
const read = () => prisma.orm.public.Posts.first({ id: postId });

beforeEach(async () => {
  explicit = true;
  classificationFailure = false;
  embeddingFailure = false;
  editDuringInference = false;
  classify.mockClear();
  generateEmbedding.mockClear();
  userId = crypto.randomUUID();
  await prisma.orm.public.Users.create({
    displayName: "Analysis author",
    email: `${userId}@example.test`,
    id: userId,
    username: userId,
  });
  const post = await prisma.orm.public.Posts.create({
    content,
    semanticTags: [],
    userId,
  });
  postId = post.id;
});

afterEach(async () => {
  await Promise.all(
    semanticBuckets(model, vector).map((bucket) => redis.zrem(bucket, postId))
  );
  await redis.del(markerKey(), lockKey(), `rec:semantic:membership:${postId}`);
  await prisma.orm.public.Posts.where({ id: postId }).deleteAndCount();
  await prisma.orm.public.Users.where({ id: userId }).deleteAndCount();
});

afterAll(async () => {
  await closePrisma();
  redis.disconnect();
});

test("disabled Clef leaves classification pending while embedding persists in PostgreSQL and Redis", async () => {
  classificationFailure = true;
  await expect(analyze()).rejects.toThrow("classification pending");
  expect(await read()).toMatchObject({ embedding: vector, semanticTags: [] });
  expect(await retrieveSemanticCandidates(model, vector)).toContain(postId);
  expect(await redis.get(markerKey())).toBeNull();
});

test("a stale embedding cannot satisfy changed input when the provider is unavailable", async () => {
  await prisma.orm.public.Posts.where({ id: postId }).updateFirst({
    embedding: [1, 0],
    embeddingFingerprint: "previous-media-input",
    embeddingModel: model,
  });
  embeddingFailure = true;
  await expect(analyze()).rejects.toThrow("Gemini budget pending");
  await expect(analyze()).rejects.toThrow("Gemini budget pending");
  expect(classify).toHaveBeenCalledTimes(1);
  expect(generateEmbedding).toHaveBeenCalledTimes(2);
  expect(await read()).toMatchObject({
    embeddingFingerprint: "previous-media-input",
  });
  embeddingFailure = false;
  await analyze();
  expect(await read()).toMatchObject({ embedding: vector });
  await analyze();
  expect(generateEmbedding).toHaveBeenCalledTimes(3);
});

test("embedding quota preserves persisted labels and a completion marker cannot hide missing vectors", async () => {
  embeddingFailure = true;
  await expect(analyze()).rejects.toThrow("Gemini budget pending");
  expect(await read()).toMatchObject({
    explicitContent: true,
    semanticTags: ["anime"],
  });
  expect(await redis.get(markerKey())).toBe(postAnalysisFingerprint(content));
  await expect(analyze()).rejects.toThrow("Gemini budget pending");
  expect(classify).toHaveBeenCalledTimes(1);
  embeddingFailure = false;
  await analyze();
  expect(await read()).toMatchObject({ embedding: vector });
  expect(classify).toHaveBeenCalledTimes(1);
});

test("an explicit decision persists the label without moderation or a penalty", async () => {
  await analyze();
  expect(await read()).toMatchObject({
    aura: 0,
    embedding: vector,
    embeddingFingerprint: expect.any(String),
    embeddingModel: model,
    explicitContent: true,
    moderated: false,
    semanticTags: ["anime"],
  });
  expect(await redis.get(markerKey())).not.toBeNull();
});

test("a nonexplicit decision cannot clear an author's manual flag", async () => {
  await prisma.orm.public.Posts.where({ id: postId }).updateFirst({
    explicitContent: true,
  });
  explicit = false;
  await analyze();
  expect(await read()).toMatchObject({ explicitContent: true });
});

test("a concurrent content edit leaves the stale inference unwritten and unmarked", async () => {
  editDuringInference = true;
  await analyze();
  expect(await read()).toMatchObject({
    content: "Revised while inference ran",
    embedding: null,
    semanticTags: [],
  });
  expect(await redis.get(markerKey())).toBeNull();
});

test("a competing Redis lock defers analysis without changing the post", async () => {
  await redis.set(lockKey(), "other-worker", "EX", 60);
  await expect(analyze()).rejects.toThrow();
  expect(await redis.get(lockKey())).toBe("other-worker");
  expect(await read()).toMatchObject({ embedding: null, semanticTags: [] });
  expect(classify).not.toHaveBeenCalled();
});

test.each(["unchanged", "edited", "rescored"])(
  "promotion cache failure preserves analysis and retries only missing scores (%s)",
  async (state) => {
    const key = promotionDecisionKey({ id: postId, userId, content });
    const queue = "media:promotion:retry:v1";
    try {
      // Force WRONGTYPE on the promotion script without breaking durable Redis.
      await cacheRedis.lpush(key, "wrong type");
      await analyze();
      expect(await redis.get(markerKey())).toBe(
        postAnalysisFingerprint(content)
      );
      expect(await retrieveSemanticCandidates(model, vector)).toContain(postId);
      const pending = await redis.zrange(queue, 0, -1);
      expect(pending).toHaveLength(1);
      expect(pending[0]).not.toContain(content);
      await expect(retryPromotionWrites()).rejects.toThrow();
      expect(await redis.zcard(queue)).toBe(1);
      await cacheRedis.del(key);
      if (state === "edited") {
        await prisma.orm.public.Posts.where({ id: postId }).updateFirst({
          content: "New content",
        });
      }
      const newer = { ...probabilities, commercial: 0.1 };
      if (state === "rescored") {
        await recordPromotionObservations([
          { post: { id: postId, userId, content }, model: newer },
        ]);
      }
      await retryPromotionWrites();
      expect(await redis.zcard(queue)).toBe(0);
      const saved = await cacheRedis.get(key);
      if (state === "edited") {
        expect(saved).toBeNull();
      } else {
        expect(JSON.parse(saved ?? "null")).toMatchObject({
          model: state === "rescored" ? newer : probabilities,
        });
      }
      expect(classify).toHaveBeenCalledTimes(1);
      expect(generateEmbedding).toHaveBeenCalledTimes(1);
    } finally {
      await cacheRedis.del(key);
      await redis.del(queue);
    }
  }
);
