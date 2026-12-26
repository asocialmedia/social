import { afterAll, expect, mock, test } from "bun:test";
import { createHash, randomUUID } from "node:crypto";

import { redis, SHARED_TOPIC_GRAPH_PREFIX } from "@asm/db";

if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error("Run shared topic tests with bun run test --integration.");
}

const runId = randomUUID().slice(0, 8);
const humor = `humor-${runId}`;
const illustration = `illustration-${runId}`;
let tags = [humor, illustration];
let text = "";
mock.module("../../runtime/env", () => ({
  workerEnv: { CLASSIFY_ENABLED: true },
}));
mock.module("../../observability/log", () => ({
  mediaLogger: { info: () => {}, warn: () => {} },
  withSpan: (_name: string, run: () => Promise<unknown>) => run(),
}));
mock.module("./clef", () => ({
  clefSafetyVerdict: () => ({ explicit: false }),
  evaluateClef: (input: { text: string }) => {
    ({ text } = input);
    return Promise.resolve({ tags });
  },
}));
const { classifyMediaConcepts } = await import("./classify");

const fingerprint = (mediaId: string) =>
  createHash("sha256").update(mediaId).digest("hex");
const documentsKey = `${SHARED_TOPIC_GRAPH_PREFIX}documents`;
const humorKey = `${SHARED_TOPIC_GRAPH_PREFIX}neighbors:${humor}`;
const illustrationKey = `${SHARED_TOPIC_GRAPH_PREFIX}neighbors:${illustration}`;
const classifiedId = randomUUID();

afterAll(async () => {
  try {
    await redis
      .multi()
      .del(humorKey, illustrationKey)
      .zrem(`${SHARED_TOPIC_GRAPH_PREFIX}nodes`, humorKey, illustrationKey)
      .zrem(documentsKey, fingerprint(classifiedId))
      .exec();
  } finally {
    redis.disconnect();
  }
});

test("OCR captions inform the model without adding arbitrary n-grams to the graph", async () => {
  const result = await classifyMediaConcepts({
    mediaId: classifiedId,
    ocrText: "SORRY BRO YOUR MEME IS STILL UNDER CONSTRUCTION",
    transcript: "I just can't believe you were lying. #watermark",
  });
  expect(result.tags).toEqual([humor, illustration]);
  expect(await redis.zrange(humorKey, "0", "-1", "WITHSCORES")).toEqual([
    illustration,
    "1",
  ]);
  expect(await redis.zrange(illustrationKey, "0", "-1")).toEqual([humor]);
  expect(
    await redis.zscore(documentsKey, fingerprint(classifiedId))
  ).not.toBeNull();
  expect(text).toContain("UNDER CONSTRUCTION");
  expect(text).toContain("lying");
});

test("an empty model decision stays empty instead of inventing transcript entities", async () => {
  tags = [];
  const mediaId = randomUUID();
  const result = await classifyMediaConcepts({
    mediaId,
    transcript: "just want this okay",
  });
  expect(result.tags).toEqual([]);
  expect(await redis.zscore(documentsKey, fingerprint(mediaId))).toBeNull();
});
