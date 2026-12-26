import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import {
  closePrisma,
  closeQueueConnections,
  getQueue,
  NOTIFICATIONS_QUEUE,
  prisma,
} from "@asm/db";

import { createAnalysisFixture } from "../../test-support/analysis-fixture";

const { workerEnv } = await import("../../runtime/env");
for (const [key, value] of Object.entries({
  EMBEDDING_ENABLED: false,
  GEMINI_API_KEY: "test-key-no-network",
  MULTIMODAL_EMBEDDING_ENABLED: false,
  WHISPER_ENABLED: true,
})) {
  Object.defineProperty(workerEnv, key, { configurable: true, value });
}

let captionsKey: string | null;
let transcript: string | null;
mock.module("../../analyze/extraction/transcribe", () => ({
  transcribeMediaAudio: () =>
    Promise.resolve({ captionsKey, status: "completed", transcript }),
}));
mock.module("../../analyze/extraction/ocr", () => ({
  extractImageText: () => Promise.resolve(null),
}));
mock.module("../../analyze/classification/clef", () => ({
  ClefDeferredError: class extends Error {},
  prepareClefImage: () => Promise.resolve(Buffer.alloc(0)),
}));
mock.module("../../analyze/embedding/embedding", () => ({
  embeddingModelId: () => "test:v1",
  generateTextEmbedding: () => Promise.resolve([]),
  normalizeVector: (vector: number[]) => vector,
}));
mock.module("../../analyze/classification/classify", () => ({
  classifyMediaConcepts: () =>
    Promise.resolve({
      safety: { explicit: false },
      semantics: { model: "test" },
      tags: [],
    }),
}));
const { processMediaAnalyze } = await import("./analyze");

const tables = prisma.orm.public;
let postAuthor: string;
let uploader: string;
let postId: string;
const media: Awaited<ReturnType<typeof createAnalysisFixture>>[] = [];

function notifications() {
  return tables.Notifications.where((notification) =>
    notification.recipientId.in([postAuthor, uploader])
  );
}

beforeEach(async () => {
  if (process.env.ASM_TEST_CONTAINERS !== "1") {
    throw new Error(
      "Run notification analysis tests with bun run test --integration."
    );
  }
  postAuthor = crypto.randomUUID();
  uploader = crypto.randomUUID();
  await tables.Users.createAll(
    [postAuthor, uploader].map((id) => ({ displayName: id, id, username: id }))
  );
  const post = await tables.Posts.create({
    content: "Audio fixture",
    userId: postAuthor,
  });
  postId = post.id;
  captionsKey = "fixture/captions.vtt";
  transcript = "Transcript fixture";
});

afterEach(async () => {
  await Promise.all(media.splice(0).map((fixture) => fixture.clean()));
  const rows = await notifications().all();
  const queue = getQueue(NOTIFICATIONS_QUEUE);
  await Promise.all(
    rows.map(async ({ id }) => {
      const job = await queue.getJob(`notification-created-${id}`);
      await job?.remove();
    })
  );
  await notifications().deleteAndCount();
  await tables.Posts.where({ id: postId }).deleteAndCount();
  await tables.Users.where((row) =>
    row.id.in([postAuthor, uploader])
  ).deleteAndCount();
});

afterAll(async () => {
  await closeQueueConnections();
  await closePrisma();
});

async function analyze(attachToPost: boolean) {
  const fixture = await createAnalysisFixture("AUDIO", {
    postId: attachToPost ? postId : null,
    userId: uploader,
  });
  media.push(fixture);
  await fixture.put("fixture input for the transcription provider");
  expect(await processMediaAnalyze({ mediaId: fixture.id })).toMatchObject({
    outcome: "analyzed",
  });
}

async function expectDelivery(recipientId: string, parentId: string | null) {
  const rows = await notifications().all();
  expect(rows).toHaveLength(1);
  const [notification] = rows;
  expect(notification).toMatchObject({
    _type: "TRANSCRIPTION",
    postId: parentId,
    recipientId,
  });
  const job = await getQueue(NOTIFICATIONS_QUEUE).getJob(
    `notification-created-${notification?.id}`
  );
  expect(job).toMatchObject({
    data: { notificationId: notification?.id, recipientId },
    name: "notification-created",
  });
}

test("attached media notifies the post owner once across two completed transcriptions", async () => {
  await analyze(true);
  await expectDelivery(postAuthor, postId);
  await analyze(true);
  await expectDelivery(postAuthor, postId);
});

test("unattached media notifies the uploader after a transcript-only result", async () => {
  captionsKey = null;
  await analyze(false);
  await expectDelivery(uploader, null);
});

test("captions-only results notify the post owner", async () => {
  transcript = null;
  await analyze(true);
  await expectDelivery(postAuthor, postId);
});

test("a response without captions or a transcript creates no notification", async () => {
  captionsKey = null;
  transcript = null;
  await analyze(true);
  expect(await notifications().all()).toEqual([]);
});
