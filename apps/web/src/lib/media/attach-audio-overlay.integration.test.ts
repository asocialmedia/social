import { afterAll, afterEach, beforeEach, expect, test } from "bun:test";

import {
  closePrisma,
  closeQueueConnections,
  getQueue,
  MEDIA_PROCESS_QUEUE,
  prisma,
} from "@asm/db";
import {
  DeleteObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
} from "@aws-sdk/client-s3";

import { disposableUsers } from "@/lib/test-support/disposable-users";

import { attachAudioOverlay } from "./media-pipeline";
import { ASMOB_BUCKET, asmobClient } from "./object-storage";

const users = disposableUsers("Audio overlay tests");
const tables = prisma.orm.public;
const queue = getQueue(MEDIA_PROCESS_QUEUE);
const ids = new Set<string>();
const objects = new Set<string>();
let userId: string;
let video: string;
let audio: string;

type MediaCreate = Parameters<typeof tables.PostMedia.create>[0];
async function create(
  _type: "AUDIO" | "VIDEO" | "IMAGE",
  overrides: Partial<MediaCreate> = {}
) {
  const row = await tables.PostMedia.create({
    _type,
    status: "READY",
    url: "",
    userId,
    ...overrides,
  });
  ids.add(row.id);
  return row.id;
}
const attach = (audioOverlayId: string | null = audio, mediaId = video) =>
  attachAudioOverlay({ audioOverlayId, mediaId, userId });

async function jobs() {
  const pending = await queue.getJobs(["waiting", "prioritized", "delayed"]);
  return pending.filter((job) => ids.has(job.data.mediaId));
}

async function addDerivative(variant: string) {
  const key = `test-overlays/${video}/${variant}`;
  objects.add(key);
  await asmobClient.send(
    new PutObjectCommand({
      Body: "derivative bytes",
      Bucket: ASMOB_BUCKET,
      Key: key,
    })
  );
  await tables.PostMediaDerivatives.create({
    key,
    kind: "video_mp4",
    mediaId: video,
    mimeType: "video/mp4",
    pipelineVersion: "test",
    variant,
  });
  return key;
}

beforeEach(async () => {
  userId = await users.create();
  [video, audio] = await Promise.all([create("VIDEO"), create("AUDIO")]);
});

afterEach(async () => {
  const pending = await jobs();
  await Promise.all([
    ...pending.map((job) => job.remove()),
    ...[...objects].map((Key) =>
      asmobClient.send(new DeleteObjectCommand({ Bucket: ASMOB_BUCKET, Key }))
    ),
  ]);
  await tables.PostMedia.where((row) => row.id.in([...ids])).deleteAndCount();
  await users.clean();
  ids.clear();
  objects.clear();
});

afterAll(async () => {
  asmobClient.destroy();
  await closeQueueConnections();
  await closePrisma();
});

test("attaches an owned READY audio track without scheduling redundant processing", async () => {
  expect(await attach()).toEqual({ mediaId: video, reprocessing: false });
  expect(await tables.PostMedia.first({ id: video })).toMatchObject({
    audioOverlayId: audio,
  });
  expect(await jobs()).toEqual([]);
});

test.each(["attach", "clear"] as const)(
  "when derivatives exist, %s deletes their objects and records and queues fresh processing",
  async (operation) => {
    const keys = await Promise.all([
      addDerivative("small"),
      addDerivative("large"),
    ]);
    if (operation === "clear") {
      await tables.PostMedia.where({ id: video }).updateFirst({
        audioOverlayId: audio,
      });
    }
    const target = operation === "attach" ? audio : null;
    expect(await attach(target)).toEqual({
      mediaId: video,
      reprocessing: true,
    });
    expect(await tables.PostMedia.first({ id: video })).toMatchObject({
      audioOverlayId: target,
    });
    expect(
      await tables.PostMediaDerivatives.where({ mediaId: video }).all()
    ).toEqual([]);
    await Promise.all(
      keys.map((Key) =>
        expect(
          asmobClient.send(new HeadObjectCommand({ Bucket: ASMOB_BUCKET, Key }))
        ).rejects.toMatchObject({ $metadata: { httpStatusCode: 404 } })
      )
    );
    const pending = await jobs();
    expect(pending).toHaveLength(1);
    expect(pending[0]?.id).toStartWith(`process-${video}-overlay-`);
  }
);

test("rejects foreign, non-video, and terminal media", async () => {
  const foreignUser = await users.create();
  const foreign = await create("VIDEO", { userId: foreignUser });
  const image = await create("IMAGE");
  const statuses = ["DELETED", "REJECTED", "FAILED"] as const;
  const terminal = await Promise.all(
    statuses.map((status) => create("VIDEO", { status }))
  );
  await Promise.all(
    [foreign, image, ...terminal].map((id) =>
      expect(attach(audio, id)).rejects.toMatchObject({
        name: "UploadPolicyError",
        status: 404,
      })
    )
  );
});

test("rejects foreign, non-audio, and unready tracks", async () => {
  const foreignUser = await users.create();
  const foreign = await create("AUDIO", { userId: foreignUser });
  const unready = await create("AUDIO", { status: "SCANNING" });
  await expect(attach(foreign)).rejects.toMatchObject({
    name: "UploadPolicyError",
    status: 404,
  });
  await expect(attach(video)).rejects.toMatchObject({
    name: "UploadPolicyError",
    status: 404,
  });
  await expect(attach(unready)).rejects.toMatchObject({
    name: "UploadPolicyError",
    status: 409,
  });
  expect(await tables.PostMedia.first({ id: video })).toMatchObject({
    audioOverlayId: null,
  });
});

test("maps the real PostgreSQL unique constraint to a conflict", async () => {
  const first = await create("VIDEO", { audioOverlayId: audio });
  await expect(attach()).rejects.toMatchObject({
    name: "UploadPolicyError",
    status: 409,
  });
  expect(await tables.PostMedia.first({ id: first })).toMatchObject({
    audioOverlayId: audio,
  });
  expect(await tables.PostMedia.first({ id: video })).toMatchObject({
    audioOverlayId: null,
  });
});
