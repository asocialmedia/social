import { canViewCommunity, consumeRateLimit, prisma } from "@asm/db";
import { isMessageDocumentMime } from "@asm/media";
import { GetObjectCommand, S3ServiceException } from "@aws-sdk/client-s3";
import { NextResponse } from "next/server";

import { getSessionFromApi } from "@/lib/auth/session";
import { authorizeMediaAccess } from "@/lib/media/authorize-media";
import { downloadBlueskyMedia } from "@/lib/media/bluesky-download";
import { downloadBudgets } from "@/lib/media/download-policy";
import { mediaContentIsExplicit } from "@/lib/media/media-content-policy";
import { mediaError, mediaJsonError } from "@/lib/media/media-responses";
import {
  resolveDenWallpaperConversationId,
  resolveMessageMediaMembership,
} from "@/lib/media/message-media-access";
import { ASMOB_BUCKET, asmobClient } from "@/lib/media/object-storage";
import { getWebLogger } from "@/lib/otel";
import { explicitContentEnabled } from "@/lib/posts/explicit-content-enabled";
import {
  getContentDisposition,
  isBlockedMediaMime,
  shouldForceAttachment,
} from "@/lib/utils/mime-utils";

// Streams the stored object back as a forced download. The database row is
// never serialized to the client: only the bytes and a filename leave the
// server, so storage keys and ownership metadata stay private.
export async function GET(
  request: Request,
  ctx: { params: Promise<{ mediaId: string }> }
) {
  const session = await getSessionFromApi();
  const user = session?.user;
  if (!user) {
    return mediaJsonError("Unauthorized", 401);
  }

  const { mediaId } = await ctx.params;
  if (request.headers.get("sec-fetch-site") === "cross-site") {
    return mediaError("Forbidden", 403);
  }
  const params = new URL(request.url).searchParams;
  const target =
    mediaId === "bluesky"
      ? JSON.stringify([params.get("uri"), params.get("index")])
      : mediaId;
  if (target.length > 640) {
    return mediaError("Invalid target", 400);
  }
  for (const budget of downloadBudgets(user.id, target)) {
    // oxlint-disable-next-line no-await-in-loop -- reject bursts before allocating per-attachment keys
    const result = await consumeRateLimit({ ...budget, failClosed: true });
    if (!result.allowed) {
      return new Response(null, {
        status: result.unavailable ? 503 : 429,
        headers: {
          "Cache-Control": "no-store",
          "Retry-After": String(result.retryAfterSeconds),
        },
      });
    }
  }
  if (mediaId === "bluesky") {
    return downloadBlueskyMedia(request, user.id);
  }
  const media = await prisma.orm.public.PostMedia.select(
    "safety",
    "altText",
    "ocrText",
    "commentId",
    "key",
    "messageConversationId",
    "mimeType",
    "_type",
    "originalName",
    "postId",
    "publishedKey",
    "size",
    "status",
    "userId"
  )
    .include("post", (post) =>
      post
        .select("content", "semanticTags", "explicitContent")
        .include("community", (community) =>
          community.select("id", "_type", "mature")
        )
    )
    .include("comment", (comment) =>
      comment
        .select("content")
        .include("post", (post) =>
          post
            .select("content", "semanticTags", "explicitContent")
            .include("community", (community) =>
              community.select("id", "_type", "mature")
            )
        )
    )
    .where({ id: mediaId })
    .first();
  if (!media) {
    return mediaError("Media not found", 404);
  }

  if (
    mediaContentIsExplicit(media) &&
    !(await explicitContentEnabled(user.id))
  ) {
    return mediaError("Media not found", 404);
  }

  // Lifecycle gate — mirrors the main serving route's isServableMedia.
  // REJECTED/DELETED rows are never downloadable, and pre-READY pipeline
  // rows that have not yet published are not servable either. Legacy rows
  // (UPLOADING with a real key) remain downloadable until backfill converts
  // them; once converted to REJECTED the gate blocks them too.
  if (
    media.status === "REJECTED" ||
    media.status === "DELETED" ||
    media.status === "FAILED"
  ) {
    return mediaError("Media not found", 404);
  }
  if (
    media.status !== "READY" &&
    !media.publishedKey &&
    media.key.length === 0
  ) {
    return mediaError("Media not found", 404);
  }

  if (
    !media.postId &&
    !media.commentId &&
    media.mimeType.startsWith("image/")
  ) {
    media.messageConversationId ??= await resolveDenWallpaperConversationId(
      mediaId,
      user.id
    );
  }
  const community = media.post?.community ?? media.comment?.post?.community;
  const isPrivateCommunityPost = community?._type === "PRIVATE";
  const decision = await authorizeMediaAccess(
    { ...media, isPrivateCommunityPost },
    user,
    {
      isCommunityMember:
        isPrivateCommunityPost && community
          ? await canViewCommunity(
              { id: community.id, type: community._type },
              user.id
            )
          : false,
      isConversationMember: await resolveMessageMediaMembership(
        media.messageConversationId,
        user.id,
        mediaId
      ),
    }
  );
  if (!decision.allowed) {
    return mediaError(
      decision.status === 401 ? "Unauthorized" : "Media not found",
      decision.status
    );
  }

  const messageDocument =
    media._type === "DOCUMENT" &&
    Boolean(media.messageConversationId) &&
    isMessageDocumentMime(media.mimeType);
  // Documents are only supported as message attachments, and only through this
  // forced-download route. Active content stays blocked everywhere else.
  if (
    (media._type === "DOCUMENT" && !messageDocument) ||
    (isBlockedMediaMime(media.mimeType) && !messageDocument)
  ) {
    return mediaError("Unsupported media type", 415);
  }

  const objectKey = media.publishedKey || media.key;
  if (!objectKey) {
    return mediaError("Media not found", 404);
  }

  try {
    const response = await asmobClient.send(
      new GetObjectCommand({
        Bucket: ASMOB_BUCKET,
        Key: objectKey,
      })
    );
    if (!response.Body) {
      return mediaError("Media content not found", 404);
    }

    const body =
      "transformToWebStream" in (response.Body as object)
        ? (
            response.Body as unknown as {
              transformToWebStream: () => ReadableStream;
            }
          ).transformToWebStream()
        : (response.Body as ReadableStream);

    const filename = media.originalName || objectKey.split("/").pop() || "file";
    const headers = new Headers({ "Cache-Control": "private, no-store" });
    headers.set(
      "Content-Type",
      messageDocument
        ? "application/octet-stream"
        : response.ContentType || media.mimeType || "application/octet-stream"
    );
    // Downloads are always attachments; SVG/text payloads can never opt out.
    headers.set("Content-Disposition", getContentDisposition(filename, false));
    if (messageDocument || shouldForceAttachment(media.mimeType)) {
      headers.set("X-Content-Type-Options", "nosniff");
    }
    if (response.ContentLength) {
      headers.set("Content-Length", response.ContentLength.toString());
    }

    return new NextResponse(body, { headers });
  } catch (error) {
    // A row whose stored object vanished from storage is a missing asset,
    // not a server fault - respond like an unknown media id.
    if (
      error instanceof S3ServiceException &&
      (error.name === "NoSuchKey" || error.$metadata.httpStatusCode === 404)
    ) {
      return mediaError("Media not found", 404);
    }
    const logger = getWebLogger();
    if (logger) {
      logger.error({ error, mediaId }, "Media download failed");
    } else {
      console.error("Media download failed:", error);
    }
    return new NextResponse("Internal Server Error", { status: 500 });
  }
}
