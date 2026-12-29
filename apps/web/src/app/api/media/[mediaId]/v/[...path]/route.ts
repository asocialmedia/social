import { createHash } from "node:crypto";

import { and, canViewCommunity, prisma } from "@asm/db";
import {
  acceptsAvif,
  hlsBaseFromMasterKey,
  IMAGE_DELIVERY_WIDTHS,
  selectImageDerivative,
} from "@asm/media";
import { GetObjectCommand, S3ServiceException } from "@aws-sdk/client-s3";
import { metrics } from "@opentelemetry/api";
import { NextResponse } from "next/server";

import { getSessionFromApi } from "@/lib/auth/session";
import { authorizeMediaAccess } from "@/lib/media/authorize-media";
import { recordDeliveryPayload } from "@/lib/media/delivery-metrics";
import {
  isOwnedMediaDraft,
  resolveOwningCommunity,
} from "@/lib/media/media-access";
import { mediaContentIsExplicit } from "@/lib/media/media-content-policy";
import { mediaError } from "@/lib/media/media-responses";
import {
  DERIVATIVE_MIME_BY_EXT,
  parseVariantRequest,
  hlsGeneration,
  hlsGenerationKey,
  pinHlsManifest,
} from "@/lib/media/media-variants";
import {
  resolveDenWallpaperConversationId,
  resolveMessageMediaMembership,
} from "@/lib/media/message-media-access";
import {
  ASMOB_BUCKET,
  asmobClient,
  generatePresignedUrl,
} from "@/lib/media/object-storage";
import { mediaRequestWasCancelled } from "@/lib/media/request-cancellation";
import { getWebLogger } from "@/lib/otel";
import { explicitContentEnabled } from "@/lib/posts/explicit-content-enabled";

const progressiveRequests = metrics
  .getMeter("asm-web")
  .createCounter("asm.media.progressive.requests");

// Serves pipeline-generated derivatives: /api/media/{id}/v/{name}
//   images    thumb-webp, thumb-jpg, sm-webp, md-webp, lg-webp, orig-img-webp
//   video     poster, mp4-h264, hls/master.m3u8, hls/<segments>
//   audio     audio-opus (webm), audio-aac (m4a), wave-peaks.json
// Derivatives exist only for READY media; the lookup doubles as the lifecycle
// gate. Object keys never reach the client. Byte ranges are honored so
// <video> playback through a variant URL can seek without downloading the
// whole derivative.

// rustfs rejects SigV4 requests that sign a Range header, so ranged reads go
// through a presigned URL with Range applied at fetch time instead of through
// the SDK client. Same workaround as the main serving route.
async function fetchRange(
  objectKey: string,
  range: string,
  signal: AbortSignal
): Promise<Response> {
  const presignedUrl = await generatePresignedUrl(objectKey);
  return await fetch(presignedUrl, { headers: { Range: range }, signal });
}

function buildRangeNotSatisfiable(
  contentRangeHeader?: string | null
): NextResponse {
  const headers = new Headers();
  headers.set("Accept-Ranges", "bytes");
  if (contentRangeHeader) {
    headers.set("Content-Range", contentRangeHeader);
  }
  return new NextResponse("Range Not Satisfiable", { headers, status: 416 });
}

// Storage answers a missing object with NoSuchKey (HTTP 404). Distinguishing
// it from real faults lets serving routes return a client-facing 404 while
// genuinely broken storage surfaces as a 500.
function isObjectNotFoundError(error: unknown): boolean {
  if (!(error instanceof S3ServiceException)) {
    return false;
  }
  return error.name === "NoSuchKey" || error.$metadata.httpStatusCode === 404;
}

export async function GET(
  request: Request,
  context: {
    params: Promise<{ mediaId: string; path: string[] }>;
  }
): Promise<Response> {
  const { mediaId, path: rawPath } = await context.params;
  if (!mediaId || !Array.isArray(rawPath)) {
    return mediaError("Not found", 400);
  }

  // Ownership/visibility is read fresh (never cached), mirroring the main
  // serving route.
  const ownership = await prisma.orm.public.PostMedia.select(
    "safety",
    "altText",
    "ocrText",
    "commentId",
    "detectedMime",
    "key",
    "messageConversationId",
    "mimeType",
    "postId",
    "publishedKey",
    "status",
    "userId"
  )
    .include("comment", (comment) =>
      comment
        .select("postId", "content")
        .include("post", (post) =>
          post
            .select("communityId", "content", "semanticTags", "explicitContent")
            .include("community", (community) =>
              community.select("id", "_type", "mature")
            )
        )
    )
    .include("post", (post) =>
      post
        .select("communityId", "content", "semanticTags", "explicitContent")
        .include("community", (community) =>
          community.select("id", "_type", "mature")
        )
    )
    .where({ id: mediaId })
    .first();
  const mappedOwnership = ownership
    ? {
        ...ownership,
        comment: ownership.comment
          ? {
              ...ownership.comment,
              post: ownership.comment.post
                ? {
                    ...ownership.comment.post,
                    community: ownership.comment.post.community
                      ? {
                          ...ownership.comment.post.community,
                          type: ownership.comment.post.community._type,
                        }
                      : null,
                  }
                : null,
            }
          : null,
        post: ownership.post
          ? {
              ...ownership.post,
              community: ownership.post.community
                ? {
                    ...ownership.post.community,
                    type: ownership.post.community._type,
                  }
                : null,
            }
          : null,
      }
    : null;
  if (!mappedOwnership || mappedOwnership.status !== "READY") {
    return mediaError("Media not found", 404);
  }
  const session = await getSessionFromApi();
  const viewer = session?.user ?? null;
  const isExplicitMedia = mediaContentIsExplicit(mappedOwnership);
  if (
    !mappedOwnership.postId &&
    !mappedOwnership.commentId &&
    mappedOwnership.mimeType.startsWith("image/")
  ) {
    mappedOwnership.messageConversationId ??=
      await resolveDenWallpaperConversationId(mediaId, viewer?.id);
  }
  if (
    isExplicitMedia &&
    !isOwnedMediaDraft(mappedOwnership, viewer) &&
    !(await explicitContentEnabled(viewer?.id ?? ""))
  ) {
    return mediaError("Media not found", 404);
  }
  const isConversationMember = await resolveMessageMediaMembership(
    mappedOwnership.messageConversationId,
    viewer?.id,
    mediaId
  );
  const owningCommunity = resolveOwningCommunity(mappedOwnership);
  const isPrivateCommunityPost = owningCommunity?.type === "PRIVATE";
  const isCommunityMember =
    isPrivateCommunityPost && owningCommunity
      ? await canViewCommunity(owningCommunity, viewer?.id ?? "")
      : false;
  const decision = await authorizeMediaAccess(
    {
      commentId: mappedOwnership.commentId,
      isPrivateCommunityPost,
      messageConversationId: mappedOwnership.messageConversationId,
      postId: mappedOwnership.postId,
      userId: mappedOwnership.userId,
    },
    viewer,
    {
      isCommunityMember,
      isConversationMember,
    }
  );
  if (!decision.allowed) {
    return mediaError("Media not found", decision.status);
  }

  const parsed = parseVariantRequest(rawPath);
  if (!parsed) {
    return mediaError("Not found", 404);
  }
  const progressive =
    "kind" in parsed && (parsed.kind === "mp4" || parsed.kind === "webm");
  const ranged = request.headers.has("range");
  const recordPlayback = (status: number) => {
    if (progressive) {
      progressiveRequests.add(1, { ranged, status });
    }
  };

  try {
    if (
      "kind" in parsed &&
      parsed.kind === "mp4" &&
      parsed.variant === "h264" &&
      new URL(request.url).searchParams.get("availability") === "1"
    ) {
      const rows = await prisma.orm.public.PostMediaDerivatives.select(
        "kind",
        "variant"
      )
        .where({ mediaId })
        .all();
      return Response.json(
        {
          hls: rows.some(
            (row) => row.kind === "hls" && row.variant === "master"
          ),
          progressive: rows.some(
            (row) => row.kind === "mp4" && row.variant === "h264"
          ),
        },
        { headers: { "Cache-Control": "private, no-store" } }
      );
    }
    let objectKey: string | null = null;
    let derivativeMime: string | undefined;
    let isFallback = false;
    let generation: string | null = null;

    if ("hlsFile" in parsed) {
      const master = await prisma.orm.public.PostMediaDerivatives.select("key")
        .where((derivative) =>
          and(
            derivative.kind.eq("hls"),
            derivative.mediaId.eq(mediaId),
            derivative.variant.eq("master")
          )
        )
        .first();
      if (!master) {
        return mediaError("Not found", 404);
      }
      const requestedGeneration = new URL(request.url).searchParams.get("g");
      generation = requestedGeneration ?? hlsGeneration(master.key);
      objectKey = requestedGeneration
        ? hlsGenerationKey(mediaId, requestedGeneration, parsed.hlsFile)
        : `${hlsBaseFromMasterKey(master.key)}/${parsed.hlsFile}`;
      if (!objectKey) {
        return mediaError("Not found", 404);
      }
    } else if (
      parsed.kind in IMAGE_DELIVERY_WIDTHS ||
      parsed.kind === "orig-img"
    ) {
      const candidates = await prisma.orm.public.PostMediaDerivatives.select(
        "key",
        "kind",
        "variant",
        "sizeBytes",
        "mimeType"
      )
        .where({ mediaId })
        .all();
      const selected = selectImageDerivative(
        candidates,
        parsed.kind,
        parsed.variant,
        acceptsAvif(request.headers.get("accept")) ||
          new URL(request.url).searchParams.get("format") === "avif"
      );
      objectKey = selected?.key ?? null;
      derivativeMime = selected?.mimeType;
    } else {
      const derivative = await prisma.orm.public.PostMediaDerivatives.select(
        "key",
        "mimeType"
      )
        .where((candidate) =>
          and(
            candidate.kind.eq(parsed.kind),
            candidate.mediaId.eq(mediaId),
            candidate.variant.eq(parsed.variant)
          )
        )
        .first();
      objectKey = derivative?.key ?? null;
      derivativeMime = derivative?.mimeType;
      if (!objectKey && parsed.kind === "webm" && parsed.variant === "av1") {
        const compatible = await prisma.orm.public.PostMediaDerivatives.select(
          "key",
          "mimeType"
        )
          .where({ kind: "mp4", mediaId, variant: "h264" })
          .first();
        objectKey = compatible?.key ?? null;
        derivativeMime = compatible?.mimeType;
      }
    }

    let mimeType: string;
    if (objectKey) {
      const extension = objectKey.split(".").pop()?.toLowerCase() ?? "";
      mimeType =
        derivativeMime ??
        DERIVATIVE_MIME_BY_EXT[extension] ??
        "application/octet-stream";
    } else {
      // Graceful fallback: READY media without the requested derivative
      // (legacy rows, GIFs, exotic formats) serves its published original
      // instead of 404ing, so callers can always point at a variant URL.
      if (mappedOwnership.status !== "READY") {
        return mediaError("Not found", 404);
      }
      objectKey = mappedOwnership.publishedKey ?? (mappedOwnership.key || null);
      isFallback = true;
      if (!objectKey) {
        return mediaError("Not found", 404);
      }
      mimeType =
        mappedOwnership.detectedMime ??
        mappedOwnership.mimeType ??
        "application/octet-stream";
    }

    // Playlists are small, rewritten documents. Storage offsets refer to
    // unpinned bytes and cannot be served as ranges of the response.
    const manifest = objectKey.endsWith(".m3u8");
    const range = manifest
      ? undefined
      : request.headers.get("range") || undefined;

    let body: ReadableStream<Uint8Array>;
    let status = 200;
    const headers = new Headers();
    headers.set("Content-Type", mimeType);
    headers.set("Vary", "Accept");
    // Only public post-linked media is immutable and safe to share-cache.
    // Everything else is viewer-gated - message media (membership + blocks can
    // be revoked at any time), a private community's media, and comment/draft
    // media - so it must never be stored: a cached copy would keep serving
    // after a block, unfriend, deletion, or membership revocation. This mirrors
    // the main serving route's policy so the two cannot drift.
    let cacheControl = "private, no-store";
    if (mappedOwnership.postId && !isPrivateCommunityPost && !isExplicitMedia) {
      cacheControl = isFallback
        ? "public, max-age=15, must-revalidate"
        : "public, max-age=300, must-revalidate";
    }
    // A CDN caching a streamed 200 without Content-Length can replay the
    // entire clip for every seek. Keep browser caching for public video.
    if (progressive) {
      headers.set("CDN-Cache-Control", "no-store");
      cacheControl = cacheControl.replace(/^public,/, "private,");
    }
    headers.set("Cache-Control", cacheControl);
    const shared = cacheControl.startsWith("public");
    if (manifest && shared) {
      headers.set(
        "Cache-Control",
        objectKey.endsWith("/master.m3u8")
          ? "public, no-cache, must-revalidate"
          : "public, max-age=60, must-revalidate"
      );
    }
    headers.set("Accept-Ranges", manifest ? "none" : "bytes");
    headers.set("X-Content-Type-Options", "nosniff");
    const revalidate = (representation: string | Uint8Array) => {
      const etag = `"${createHash("sha256").update(representation).digest("hex")}"`;
      headers.set("ETag", etag);
      return (
        shared &&
        !range &&
        request.headers
          .get("if-none-match")
          ?.split(",")
          .some((value) => value.trim().replace(/^W\//, "") === etag)
      );
    };
    if (!manifest && revalidate(objectKey)) {
      return new NextResponse(null, { headers, status: 304 });
    }

    if (range) {
      const upstream = await fetchRange(objectKey, range, request.signal);
      if (upstream.status === 416) {
        recordPlayback(416);
        return buildRangeNotSatisfiable(upstream.headers.get("content-range"));
      }
      const contentRange = upstream.headers.get("content-range");
      if (!upstream.ok || upstream.status !== 206 || !contentRange) {
        // A ranged read of a missing object must answer 404, not 500. The
        // non-ranged path below lets the SDK throw S3ServiceException, which
        // isObjectNotFoundError maps to 404; throwing a plain Error here made
        // the same absent asset answer 500 on ranged requests, which is what
        // <video> sends, so every seek on a lost object looked like a server
        // fault instead of a missing asset.
        if (upstream.status === 404) {
          recordPlayback(404);
          return mediaError("Not found", 404);
        }
        throw new Error(
          `Storage range request failed: status=${upstream.status}`
        );
      }
      headers.set("Content-Range", contentRange);
      const contentLength = Number(upstream.headers.get("content-length") || 0);
      if (contentLength > 0) {
        headers.set("Content-Length", String(contentLength));
      }
      body = upstream.body as ReadableStream<Uint8Array>;
      status = 206;
    } else {
      const response = await asmobClient.send(
        new GetObjectCommand({
          Bucket: ASMOB_BUCKET,
          Key: objectKey,
        }),
        { abortSignal: request.signal }
      );
      if (!response.Body) {
        recordPlayback(404);
        return mediaError("Not found", 404);
      }
      if (response.ContentLength) {
        headers.set("Content-Length", String(response.ContentLength));
      }
      body =
        "transformToWebStream" in (response.Body as object)
          ? (
              response.Body as unknown as {
                transformToWebStream: () => ReadableStream<Uint8Array>;
              }
            ).transformToWebStream()
          : (response.Body as ReadableStream<Uint8Array>);
    }

    if (manifest) {
      // Both publication stages use the same master key. Validate only after
      // pinning its child URLs to the selected generation.
      const raw = await new Response(body).text();
      const playlist = new TextEncoder().encode(
        generation ? pinHlsManifest(raw, generation) : raw
      );
      if (revalidate(playlist)) {
        headers.delete("Content-Length");
        return new NextResponse(null, { headers, status: 304 });
      }
      headers.set("Content-Length", String(playlist.byteLength));
      void recordDeliveryPayload(playlist.byteLength);
      return new NextResponse(playlist, { headers, status });
    }
    void recordDeliveryPayload(
      Number(headers.get("Content-Length")) || undefined
    );
    recordPlayback(status);
    return new NextResponse(body, { headers, status });
  } catch (error) {
    // Client disconnected mid-stream (seek, scroll away, close): the request
    // is already gone, so answer with a bare 499 instead of a scary 500.
    if (mediaRequestWasCancelled(error, request.signal)) {
      recordPlayback(499);
      return new Response(null, { status: 499 });
    }
    // A READY row whose fallback/original bytes are gone from storage (crash
    // between publish and upload, corrupted duplicate rows) is a missing
    // asset, not a server fault - clients get the same shape as an unknown
    // media id.
    if (isObjectNotFoundError(error)) {
      recordPlayback(404);
      return mediaError("Not found", 404);
    }
    recordPlayback(500);
    const logger = getWebLogger();
    if (logger) {
      logger.error({ error, mediaId }, "variant proxy error");
    } else {
      console.error("Variant proxy error:", error);
    }
    return new NextResponse("Internal Server Error", { status: 500 });
  }
}
