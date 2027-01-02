import { prisma, redis, scheduleMediaCleanup } from "@asm/db";
import { DeleteObjectCommand } from "@aws-sdk/client-s3";

import { ASMOB_BUCKET, asmobClient } from "./object-storage";
import { deliverySource, writeStickerVariant } from "./sticker-delivery-source";

export async function prepareCommunitySticker({
  userId,
  stickerId,
  operationId,
  roomId,
}: {
  userId: string;
  stickerId: string;
  operationId: string;
  roomId: string;
}) {
  const previous = await prisma.orm.public.PostMedia.where({
    stickerOperationId: operationId,
    userId,
  }).first();
  if (previous) {
    const metadata = previous.techMetadata;
    if (
      metadata &&
      typeof metadata === "object" &&
      "communityRoomId" in metadata &&
      (!("stickerId" in metadata) || metadata.stickerId === stickerId) &&
      metadata.communityRoomId === roomId &&
      previous.status === "READY"
    ) {
      return previous.id;
    }
    throw new Error("Sticker operation was already used");
  }
  const source = await deliverySource(userId, stickerId);
  if (!source) {
    throw new Error("Sticker not found");
  }
  if (source === "processing") {
    throw new Error("Sticker is still processing");
  }
  const { full, thumbnail: thumb } = source;
  const size = full.sizeBytes + thumb.sizeBytes;
  const id = crypto.randomUUID();
  const copied: string[] = [];
  try {
    for (const variant of [full, thumb]) {
      const key = `community-stickers/${userId}/${id}/${variant.variant}.webp`;
      // oxlint-disable-next-line no-await-in-loop -- Track partial copies for cleanup.
      await writeStickerVariant(variant, key);
      copied.push(key);
    }
    await prisma.transaction(async (tx) => {
      await tx.orm.public.PostMedia.create({
        _type: "IMAGE",
        height: full.height,
        id,
        key: copied[0],
        mimeType: "image/webp",
        originalName: "sticker.webp",
        publishedKey: copied[0],
        size,
        status: "READY",
        stickerOperationId: operationId,
        techMetadata: {
          animated: source.animated,
          stickerId,
          communityRoomId: roomId,
          stickerOriginMediaId: source.origin,
        },
        url: "",
        userId,
        visibility: "PRIVATE",
        width: full.width,
      });
      for (const [index, variant] of [full, thumb].entries()) {
        // oxlint-disable-next-line no-await-in-loop -- Transaction writes are ordered.
        await tx.orm.public.PostMediaDerivatives.create({
          durationMs: variant.durationMs,
          height: variant.height,
          key: copied[index],
          kind: "sticker",
          mediaId: id,
          mimeType: "image/webp",
          pipelineVersion: variant.pipelineVersion,
          sizeBytes: variant.sizeBytes,
          variant: variant.variant,
          width: variant.width,
        });
      }
    });
  } catch (error) {
    await Promise.allSettled(
      copied.map((Key) =>
        asmobClient.send(new DeleteObjectCommand({ Bucket: ASMOB_BUCKET, Key }))
      )
    );
    const duplicate = await prisma.orm.public.PostMedia.where({
      stickerOperationId: operationId,
      userId,
    }).first();
    const metadata = duplicate?.techMetadata;
    if (
      duplicate?.status === "READY" &&
      metadata &&
      typeof metadata === "object" &&
      "communityRoomId" in metadata &&
      (!("stickerId" in metadata) || metadata.stickerId === stickerId) &&
      metadata.communityRoomId === roomId
    ) {
      return duplicate.id;
    }
    throw error;
  }
  await redis.incrby(`user:storage:${userId}`, size).catch(() => null);
  await scheduleMediaCleanup(id).catch(() => {
    // The orphan sweep retries missed cleanup jobs.
  });
  return id;
}
