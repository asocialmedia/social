import { afterAll, afterEach, beforeEach, expect, test } from "bun:test";

import {
  closePrisma,
  closeQueueConnections,
  getQueue,
  MEDIA_SCAN_QUEUE,
  prisma,
  redis,
  scheduleMediaCleanup,
} from "@asm/db";
import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
} from "@aws-sdk/client-s3";

import { createInitiatedUpload } from "./media-pipeline";
import { ASMOB_BUCKET, asmobClient } from "./object-storage";

if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error(
    "Run upload deduplication tests with bun run test --integration."
  );
}

const tables = prisma.orm.public;
const scanQueue = getQueue(MEDIA_SCAN_QUEUE);
const users = new Set<string>();
const conversations = new Set<string>();
const objects = new Set<string>();
const fixtureBytes = "test upload";
const sha256 = new Bun.CryptoHasher("sha256")
  .update(fixtureBytes)
  .digest("hex");
let userId: string;

async function createUser() {
  const id = crypto.randomUUID();
  users.add(id);
  await tables.Users.create({
    displayName: "Upload fixture",
    email: `${id}@example.test`,
    id,
    username: id,
  });
  return id;
}

async function createConversation() {
  const row = await tables.MessageConversations.create({});
  conversations.add(row.id);
  return row.id;
}

type MediaCreate = Parameters<typeof tables.PostMedia.create>[0];
function matchingMedia(overrides: Partial<MediaCreate> = {}) {
  const key = `media-test/${crypto.randomUUID()}`;
  return tables.PostMedia.create({
    _type: "IMAGE",
    key,
    mimeType: "image/png",
    publishedKey: key,
    sha256,
    size: fixtureBytes.length,
    status: "READY",
    url: "",
    userId,
    ...overrides,
  });
}

const initiate = (
  overrides: Partial<Parameters<typeof createInitiatedUpload>[0]> = {}
) =>
  createInitiatedUpload({
    declaredMime: "image/png",
    fileName: "image.png",
    fileSize: fixtureBytes.length,
    purpose: "post",
    sha256,
    userId,
    ...overrides,
  });

const readMedia = (id: string) => tables.PostMedia.first({ id });
const cleanupJob = (id: string) => scanQueue.getJob(`media-cleanup-${id}`);

beforeEach(async () => {
  userId = await createUser();
});

afterEach(async () => {
  const media = await tables.PostMedia.where((row) =>
    row.userId.in([...users])
  ).all();
  await Promise.all([
    ...media.map(async ({ id }) => {
      const job = await cleanupJob(id);
      await job?.remove();
    }),
    ...[...objects].map((Key) =>
      asmobClient.send(new DeleteObjectCommand({ Bucket: ASMOB_BUCKET, Key }))
    ),
    ...[...users].map((id) => redis.del(`user:storage:${id}`)),
  ]);
  await tables.PostMedia.where((row) =>
    row.userId.in([...users])
  ).deleteAndCount();
  if (conversations.size > 0) {
    await tables.MessageConversations.where((row) =>
      row.id.in([...conversations])
    ).deleteAndCount();
  }
  await tables.Users.where((row) => row.id.in([...users])).deleteAndCount();
  users.clear();
  conversations.clear();
  objects.clear();
});

afterAll(async () => {
  asmobClient.destroy();
  await closeQueueConnections();
  await closePrisma();
  redis.disconnect();
});

test("ordinary uploads never reuse matching lifecycle-protected or view-once photos", async () => {
  await matchingMedia({ messageLifecycleProtected: true });
  await matchingMedia({ messageViewOnce: true });
  const { deduplicated, mediaId, uploadUrl } = await initiate();
  expect(deduplicated).toBeFalsy();
  expect(uploadUrl).toBeString();
  expect(await readMedia(mediaId)).toMatchObject({
    messageLifecycleProtected: false,
    messageViewOnce: false,
    status: "UPLOADING",
  });
});

test("a new upload's presigned URL stores bytes in quarantine", async () => {
  const { deduplicated, mediaId, uploadUrl } = await initiate();
  expect(deduplicated).toBeFalsy();
  const row = await readMedia(mediaId);
  const key = row?.originalKey;
  if (!uploadUrl || !key) {
    throw new Error("Missing presigned PUT or quarantine key");
  }
  objects.add(key);
  const put = await fetch(uploadUrl, {
    body: fixtureBytes,
    headers: { "Content-Type": "image/png" },
    method: "PUT",
  });
  expect(put.ok).toBe(true);
  const object = await asmobClient.send(
    new GetObjectCommand({ Bucket: ASMOB_BUCKET, Key: key })
  );
  expect(await object.Body?.transformToString()).toBe(fixtureBytes);
});

test("READY and PROCESSING drafts are reused and keep a delayed cleanup", async () => {
  const ready = await matchingMedia();
  expect(await initiate()).toMatchObject({
    deduplicated: true,
    mediaId: ready.id,
    status: "READY",
    uploadUrl: null,
  });
  const readyCleanup = await cleanupJob(ready.id);
  expect(await readyCleanup?.getState()).toBe("delayed");
  await tables.PostMedia.where({ id: ready.id }).updateFirst({
    publishedKey: null,
    status: "PROCESSING",
  });
  expect(await initiate()).toMatchObject({
    deduplicated: true,
    mediaId: ready.id,
    status: "PROCESSING",
    uploadUrl: null,
  });
  expect(await cleanupJob(ready.id)).toBeDefined();
});

test("revives a discarded draft, replaces the old cleanup and restores quota", async () => {
  const draft = await matchingMedia({ status: "DELETED" });
  const { key } = draft;
  objects.add(key);
  await asmobClient.send(
    new PutObjectCommand({ Body: fixtureBytes, Bucket: ASMOB_BUCKET, Key: key })
  );
  await scheduleMediaCleanup(draft.id);
  const originalJob = await cleanupJob(draft.id);
  await originalJob?.changeDelay(60 * 1000);
  expect(await initiate()).toMatchObject({
    deduplicated: true,
    mediaId: draft.id,
    status: "READY",
    uploadUrl: null,
  });
  expect(await readMedia(draft.id)).toMatchObject({
    publishedKey: key,
    status: "READY",
  });
  expect(await cleanupJob(draft.id)).toMatchObject({
    delay: 24 * 60 * 60 * 1000,
  });
  expect(await redis.get(`user:storage:${userId}`)).toBe(
    String(fixtureBytes.length)
  );
});

test("clones an attached source and persists its derivative metadata", async () => {
  const post = await tables.Posts.create({
    content: "Existing upload",
    userId,
  });
  const existing = await matchingMedia({
    _type: "VIDEO",
    mimeType: "video/mp4",
    postId: post.id,
    width: 1280,
  });
  await tables.PostMediaDerivatives.create({
    key: `${existing.key}-720p`,
    kind: "video_mp4",
    mediaId: existing.id,
    mimeType: "video/mp4",
    pipelineVersion: "1",
    variant: "720p",
  });
  const res = await initiate({
    declaredMime: "video/mp4",
    fileName: "clone.mp4",
  });
  expect(res).toMatchObject({
    deduplicated: true,
    status: "READY",
    uploadUrl: null,
  });
  expect(res.mediaId).not.toBe(existing.id);
  expect(await readMedia(res.mediaId)).toMatchObject({
    postId: null,
    publishedKey: existing.key,
    width: 1280,
  });
  const derivatives = await tables.PostMediaDerivatives.where({
    mediaId: res.mediaId,
  }).all();
  expect(derivatives).toEqual([
    expect.objectContaining({ key: `${existing.key}-720p`, variant: "720p" }),
  ]);
});

test("concurrent sends to different conversations each get a correctly bound row", async () => {
  const original = await matchingMedia();
  const ids = await Promise.all([createConversation(), createConversation()]);
  const results = await Promise.all(
    ids.map((messageConversationId) =>
      initiate({
        height: 768,
        messageConversationId,
        purpose: "message",
        width: 1024,
      })
    )
  );
  expect(results.map(({ mediaId }) => mediaId)).toContain(original.id);
  expect(new Set(results.map(({ mediaId }) => mediaId)).size).toBe(2);
  const rows = await Promise.all(
    results.map(({ mediaId }) => readMedia(mediaId))
  );
  for (const [index, row] of rows.entries()) {
    expect(row).toMatchObject({
      height: 768,
      messageConversationId: ids[index],
      status: "READY",
      width: 1024,
    });
  }
  expect(
    results.every((result) => result.deduplicated && result.uploadUrl === null)
  ).toBe(true);
});

test("post draft reuse leaves the row unlinked", async () => {
  const original = await matchingMedia();
  expect(await initiate()).toMatchObject({
    deduplicated: true,
    mediaId: original.id,
  });
  expect(await readMedia(original.id)).toMatchObject({
    messageConversationId: null,
  });
});

test("audio overlays reject wrong upload types, ownership, sound type, and status", async () => {
  const image = await matchingMedia();
  const otherUser = await createUser();
  const foreign = await matchingMedia({ _type: "AUDIO", userId: otherUser });
  const pending = await matchingMedia({ _type: "AUDIO", status: "PROCESSING" });
  await expect(initiate({ audioOverlayId: image.id })).rejects.toThrow(
    "Audio overlays can only be applied to video uploads"
  );
  await expect(
    initiate({ audioOverlayId: foreign.id, declaredMime: "video/mp4" })
  ).rejects.toThrow("Sound track not found");
  await expect(
    initiate({ audioOverlayId: image.id, declaredMime: "video/mp4" })
  ).rejects.toThrow("Sound track not found");
  await expect(
    initiate({ audioOverlayId: pending.id, declaredMime: "video/mp4" })
  ).rejects.toThrow("Sound track is not ready yet");
  await expect(
    initiate({ audioOverlayId: crypto.randomUUID(), declaredMime: "video/mp4" })
  ).rejects.toThrow("Sound track not found");
});

test("stores a valid overlay and rejects an already attached track", async () => {
  const sound = await matchingMedia({ _type: "AUDIO", mimeType: "audio/mpeg" });
  const gust = {
    audioOverlayId: sound.id,
    declaredMime: "video/mp4",
    fileName: "gust.mp4",
  };
  const accepted = await initiate(gust);
  expect(await readMedia(accepted.mediaId)).toMatchObject({
    audioOverlayId: sound.id,
    status: "UPLOADING",
  });
  await expect(initiate(gust)).rejects.toThrow(
    "That sound is already attached to another gust"
  );
});
