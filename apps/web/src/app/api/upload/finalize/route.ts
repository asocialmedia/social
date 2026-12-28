import { and, deleteObject, enqueueMediaScan, prisma } from "@asm/db";
import { maxBytesForType } from "@asm/media";
import { NextResponse } from "next/server";
import { z } from "zod";

import { getSessionFromApi } from "@/lib/auth/session";
import {
  headStoredObject,
  MEDIA_LIMITS,
  UploadPolicyError,
} from "@/lib/media/media-pipeline";
import { getWebLogger } from "@/lib/otel";

// Completes a presigned direct upload. Verifies the object actually landed in
// quarantine, enforces the declared size against reality, moves the row into
// the QUARANTINED state and hands off to the scanning pipeline.
const finalizeSchema = z.object({
  mediaId: z.string().min(1).max(64),
});

export async function POST(request: Request) {
  const startedAt = performance.now();
  const session = await getSessionFromApi();
  const user = session?.user;
  if (!user) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const parsed = finalizeSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json({ error: "Invalid request" }, { status: 400 });
  }
  const { mediaId } = parsed.data;

  const media = await prisma.orm.public.PostMedia.select(
    "id",
    "originalKey",
    "size",
    "_type",
    "status",
    "userId",
    "incognitoSessionId"
  )
    .where({ id: mediaId })
    .first();
  if (!media || media.userId !== user.id) {
    // Deliberately opaque: do not reveal existence of other users' rows.
    return Response.json({ error: "Media not found" }, { status: 404 });
  }
  // An in-flight upload must not revive an ended session: if the staged row is bound to an
  // incognito session that has since ended, refuse finalization so the bytes stay
  // quarantined and cleanup can erase the staged row.
  if (media.incognitoSessionId) {
    const incognitoSession =
      await prisma.orm.public.MessageIncognitoSessions.where({
        id: media.incognitoSessionId,
      }).first();
    if (!incognitoSession || incognitoSession.endedAt !== null) {
      return Response.json(
        { error: "Incognito session ended" },
        { status: 410 }
      );
    }
  }
  if (!media.originalKey) {
    return Response.json(
      { error: "Upload was not initiated" },
      { status: 409 }
    );
  }

  try {
    // Retry a lost queue handoff without charging storage twice. Scan jobs
    // have stable IDs and the worker claims the quarantined row atomically.
    if (media.status === "QUARANTINED") {
      await enqueueMediaScan(mediaId, { sizeBytes: media.size });
      return NextResponse.json({ mediaId, status: media.status });
    }
    if (media.status !== "UPLOADING") {
      return NextResponse.json({ mediaId, status: media.status });
    }
    const storageStart = performance.now();
    const stored = await headStoredObject(media.originalKey);
    const storageMs = Math.round(performance.now() - storageStart);
    if (!stored) {
      return Response.json(
        { error: "Upload not found in storage. Retry the upload." },
        { status: 409 }
      );
    }

    const maxBytes = maxBytesForType(MEDIA_LIMITS, media._type);
    let policyError: UploadPolicyError | null = null;
    if (stored.contentLength <= 0) {
      policyError = new UploadPolicyError("Uploaded file is empty", 400);
    } else if (stored.contentLength > maxBytes) {
      policyError = new UploadPolicyError(
        `File exceeds the ${Math.floor(maxBytes / (1024 * 1024))}MB limit`,
        413
      );
    }
    if (policyError) {
      // Mark rejected from UPLOADING directly — the old catch-block only
      // matched QUARANTINED and was therefore dead code (the +1 check throws
      // before the flip). Refund is not needed here: quota is only charged
      // after a successful flip.
      await prisma.orm.public.PostMedia.where((candidate) =>
        and(
          candidate.id.eq(mediaId),
          candidate.status.eq("UPLOADING"),
          candidate.userId.eq(user.id)
        )
      ).updateAndCount({
        failureCode: "limit-exceeded",
        rejectedReason: policyError.status === 400 ? "CORRUPT" : "TOO_LARGE",
        status: "REJECTED",
      });
      if (media.originalKey) {
        try {
          await deleteObject(media.originalKey);
        } catch (error) {
          console.error(
            "Failed to delete rejected upload from quarantine:",
            error
          );
        }
      }
      return Response.json(
        { error: policyError.message },
        { status: policyError.status }
      );
    }

    // Conditional transition makes double-finalize races harmless: the loser
    // of the UPDATE affects zero rows and reports the current state.
    const transition = await prisma.orm.public.PostMedia.where((candidate) =>
      and(
        candidate.id.eq(mediaId),
        candidate.status.eq("UPLOADING"),
        candidate.userId.eq(user.id)
      )
    ).updateAndCount({
      size: stored.contentLength,
      status: "QUARANTINED",
    });
    if (transition === 0) {
      const current = await prisma.orm.public.PostMedia.select("status")
        .where({ id: mediaId })
        .first();
      return NextResponse.json({ mediaId, status: current?.status });
    }

    // Charge the storage quota counter now that bytes are real.
    try {
      const { redis } = await import("@asm/db");
      await redis.incrby(`user:storage:${user.id}`, stored.contentLength);
    } catch (error) {
      console.error("Failed to update storage quota counter:", error);
    }

    const queueStart = performance.now();
    await enqueueMediaScan(mediaId, { sizeBytes: stored.contentLength });
    getWebLogger()?.info(
      {
        bytes: stored.contentLength,
        elapsedMs: Math.round(performance.now() - startedAt),
        enqueueMs: Math.round(performance.now() - queueStart),
        storageMs,
      },
      "upload.finalize"
    );

    return NextResponse.json({ mediaId, status: "QUARANTINED" });
  } catch (error) {
    console.error("Upload finalization failed:", error);
    return Response.json({ error: "Internal Server Error" }, { status: 500 });
  }
}
