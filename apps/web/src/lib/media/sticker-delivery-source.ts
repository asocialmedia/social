import { and, prisma } from "@asm/db";
import { CopyObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";

import { ASMOB_BUCKET, asmobClient } from "./object-storage";
import { stickerOriginMediaId } from "./sticker-library";
import { packagedSticker } from "./zeph-source";

export async function deliverySource(userId: string, stickerId: string) {
  const packaged = packagedSticker(stickerId);
  if (packaged) {
    return {
      ...(await packaged),
      animated: false,
      savedId: null,
      origin: stickerId,
    };
  }

  const saved = await prisma.orm.public.UserStickers.where({
    id: stickerId,
    userId,
  }).first();
  if (!saved) {
    return null;
  }
  const source = await prisma.orm.public.PostMedia.where({
    id: saved.mediaId,
    status: "READY",
    stickerSource: true,
    userId,
  }).first();
  if (!source || source.messageConversationId || !source.publishedKey) {
    return null;
  }
  const variants = await prisma.orm.public.PostMediaDerivatives.where((row) =>
    and(
      row.mediaId.eq(source.id),
      row.kind.eq("sticker"),
      row.variant.in(["full", "thumb"])
    )
  ).all();
  const full = variants.find((variant) => variant.variant === "full");
  const thumbnail = variants.find((variant) => variant.variant === "thumb");
  if (!full?.sizeBytes || !thumbnail?.sizeBytes) {
    return "processing";
  }
  return {
    animated: saved.animated,
    savedId: saved.id,
    origin: stickerOriginMediaId(source),
    full: { ...full, sizeBytes: full.sizeBytes },
    thumbnail: { ...thumbnail, sizeBytes: thumbnail.sizeBytes },
  };
}

export async function writeStickerVariant(
  source: { body: Buffer } | { key: string },
  key: string
) {
  const target = { Bucket: ASMOB_BUCKET, Key: key };
  if ("body" in source) {
    await asmobClient.send(
      new PutObjectCommand({
        ...target,
        Body: source.body,
        ContentType: "image/webp",
      })
    );
    return;
  }
  await asmobClient.send(
    new CopyObjectCommand({
      ...target,
      CopySource: `/${ASMOB_BUCKET}/${source.key.split("/").map(encodeURIComponent).join("/")}`,
    })
  );
}
