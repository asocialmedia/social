import { afterAll, expect, test } from "bun:test";

import { closePrisma, prisma } from "@asm/db";

import { getS3, objectExists } from "../storage/s3";
import { withStorageRequests } from "../test-support/object-storage";
import { processMediaDeleteCascade } from "./delete-cascade";

if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error("Run delete cascade tests with bun run test --integration.");
}

afterAll(closePrisma);

async function createErasureFixture(suffix: string) {
  const userId = `delete-cascade-${suffix}-${crypto.randomUUID()}`;
  const mediaId = `delete-cascade-${suffix}-${crypto.randomUUID()}`;
  const originalKey = `media/${mediaId}/original.png`;
  const publishedKey = `media/${mediaId}/published.png`;
  const masterKey = `derived/v1/${mediaId}/generation/hls/master.m3u8`;
  const segmentKey = masterKey.replace("master.m3u8", "seg-1.m4s");
  await prisma.orm.public.Users.create({
    displayName: "Delete cascade fixture",
    email: `${userId}@example.test`,
    id: userId,
    username: userId.slice(0, 24),
  });
  const payload = new Uint8Array([1, 2, 3, 4]);
  await getS3().write(originalKey, payload);
  await getS3().write(publishedKey, payload);
  await getS3().write(masterKey, "#EXTM3U");
  await getS3().write(segmentKey, payload);
  await prisma.orm.public.PostMedia.create({
    _type: "IMAGE",
    failureCode: "CHAT_LIFECYCLE_ERASURE",
    id: mediaId,
    key: originalKey,
    mimeType: "image/png",
    originalKey,
    publishedKey,
    size: payload.length,
    status: "DELETED",
    url: "",
    userId,
  });
  await prisma.orm.public.PostMediaDerivatives.create({
    key: masterKey,
    kind: "hls",
    mediaId,
    mimeType: "application/vnd.apple.mpegurl",
    pipelineVersion: "1",
    variant: "master",
  });
  return { masterKey, mediaId, originalKey, publishedKey, segmentKey, userId };
}

async function cleanupFixture(mediaId: string, userId: string) {
  await prisma.orm.public.PostMediaDerivatives.where({ mediaId }).deleteFirst();
  await prisma.orm.public.PostMedia.where({ id: mediaId }).deleteFirst();
  await prisma.orm.public.Users.where({ id: userId }).deleteAndCount();
}

test("storage erasure includes HLS segments and releases the completed backlog row", async () => {
  const { masterKey, mediaId, originalKey, publishedKey, segmentKey, userId } =
    await createErasureFixture("happy");
  try {
    expect(await objectExists(originalKey)).toBe(true);
    await processMediaDeleteCascade({ mediaId });
    expect(await objectExists(originalKey)).toBe(false);
    expect(await objectExists(publishedKey)).toBe(false);
    expect(await objectExists(masterKey)).toBe(false);
    expect(await objectExists(segmentKey)).toBe(false);
    const row = await prisma.orm.public.PostMedia.where({
      id: mediaId,
    }).first();
    expect(row?.failureCode).toBe("CHAT_LIFECYCLE_ERASED");
    expect(row?.status).toBe("DELETED");
  } finally {
    await cleanupFixture(mediaId, userId);
  }
}, 30_000);

test("invalid lifecycle prefix leaves durable pending metadata and succeeds on retry", async () => {
  const userId = `delete-cascade-retry-${crypto.randomUUID()}`;
  const mediaId = `delete-cascade-retry-${crypto.randomUUID()}`;
  const originalKey = `media/${mediaId}/original.png`;
  const badMaster = `other/${mediaId}/master.m3u8`;
  await prisma.orm.public.Users.create({
    displayName: "Delete cascade retry",
    email: `${userId}@example.test`,
    id: userId,
    username: userId.slice(0, 24),
  });
  await getS3().write(originalKey, new Uint8Array([9, 9, 9]));
  await prisma.orm.public.PostMedia.create({
    _type: "IMAGE",
    failureCode: "CHAT_LIFECYCLE_ERASURE",
    id: mediaId,
    key: originalKey,
    mimeType: "image/png",
    originalKey,
    size: 3,
    status: "DELETED",
    url: "",
    userId,
  });
  await prisma.orm.public.PostMediaDerivatives.create({
    key: badMaster,
    kind: "hls",
    mediaId,
    mimeType: "application/vnd.apple.mpegurl",
    pipelineVersion: "1",
    variant: "master",
  });
  try {
    await expect(processMediaDeleteCascade({ mediaId })).rejects.toThrow(
      "Invalid lifecycle media prefix"
    );
    const pending = await prisma.orm.public.PostMedia.where({
      id: mediaId,
    }).first();
    expect(pending?.failureCode).toBe("CHAT_LIFECYCLE_ERASURE");
    await prisma.orm.public.PostMediaDerivatives.where({
      mediaId,
    }).deleteFirst();
    await processMediaDeleteCascade({ mediaId });
    const done = await prisma.orm.public.PostMedia.where({
      id: mediaId,
    }).first();
    expect(done?.failureCode).toBe("CHAT_LIFECYCLE_ERASED");
    expect(await objectExists(originalKey)).toBe(false);
  } finally {
    await cleanupFixture(mediaId, userId);
  }
}, 30_000);

test("an S3 delete denial leaves durable pending metadata and succeeds on retry", async () => {
  const { mediaId, originalKey, userId } = await createErasureFixture("denied");
  try {
    let deniedDeletes = 0;
    await expect(
      withStorageRequests(
        (request, headers) => {
          if (request.method === "DELETE") {
            deniedDeletes += 1;
            headers.delete("authorization");
          }
          return Promise.resolve();
        },
        () => processMediaDeleteCascade({ mediaId })
      )
    ).rejects.toThrow();
    expect(deniedDeletes).toBeGreaterThan(0);
    expect(await objectExists(originalKey)).toBe(true);
    expect(
      await prisma.orm.public.PostMedia.first({ id: mediaId })
    ).toMatchObject({
      failureCode: "CHAT_LIFECYCLE_ERASURE",
    });
    await processMediaDeleteCascade({ mediaId });
    expect(await objectExists(originalKey)).toBe(false);
    expect(
      await prisma.orm.public.PostMedia.first({ id: mediaId })
    ).toMatchObject({
      failureCode: "CHAT_LIFECYCLE_ERASED",
    });
  } finally {
    await cleanupFixture(mediaId, userId);
  }
});
