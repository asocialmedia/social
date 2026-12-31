import { canViewCommunity, prisma } from "@asm/db";
import { GetObjectCommand } from "@aws-sdk/client-s3";
import { NextResponse } from "next/server";

import { readOptionalViewer } from "@/lib/auth/read-viewer";
import { ASMOB_BUCKET, asmobClient } from "@/lib/media/object-storage";

const IMAGE_CONTENT_TYPES = new Set([
  "image/avif",
  "image/gif",
  "image/heic",
  "image/jpeg",
  "image/png",
  "image/svg+xml",
  "image/webp",
]);

function inferMimeFromKey(key: string): string | null {
  const ext = key.split(".").pop()?.toLowerCase();
  switch (ext) {
    case "png": {
      return "image/png";
    }
    case "jpg":
    case "jpeg": {
      return "image/jpeg";
    }
    case "webp": {
      return "image/webp";
    }
    case "gif": {
      return "image/gif";
    }
    case "svg": {
      return "image/svg+xml";
    }
    case "avif": {
      return "image/avif";
    }
    case "heic": {
      return "image/heic";
    }
    default: {
      return null;
    }
  }
}

// Community avatars live in the private ASMOB bucket and are streamed through
// this app route so content is only reachable via the app, never directly from
// object storage. Mirrors the user avatar proxy.
export async function GET(
  _request: Request,
  context: { params: Promise<{ communityId: string }> }
) {
  let restricted = false;
  const { communityId } = await context.params;

  let avatarKey: string | null = null;
  try {
    const community = await prisma.orm.public.Communities.select(
      "avatarKey",
      "id",
      "mature",
      "_type"
    )
      .where({ id: communityId })
      .first();
    if (community && (community.mature || community._type === "PRIVATE")) {
      restricted = true;
      const viewer = await readOptionalViewer();
      if (viewer instanceof Response) {
        return viewer;
      }
      if (
        !(await canViewCommunity(
          { ...community, type: community._type },
          viewer?.id ?? ""
        ))
      ) {
        return new NextResponse("Not found", { status: 404 });
      }
    }
    avatarKey = community?.avatarKey ?? null;
  } catch {
    // DB outage: 404 keeps crawlers from retry-storming; never 500.
    return new NextResponse("Avatar not found", { status: 404 });
  }
  if (!avatarKey) {
    return new NextResponse("Avatar not found", { status: 404 });
  }

  try {
    const response = await asmobClient.send(
      new GetObjectCommand({ Bucket: ASMOB_BUCKET, Key: avatarKey })
    );
    if (!response.Body || response.ContentLength === 0) {
      return new NextResponse("Avatar not found", { status: 404 });
    }

    const headers = new Headers();
    const storedType = response.ContentType || "";
    const effectiveType = IMAGE_CONTENT_TYPES.has(storedType)
      ? storedType
      : inferMimeFromKey(avatarKey);
    if (effectiveType && IMAGE_CONTENT_TYPES.has(effectiveType)) {
      headers.set("Content-Type", effectiveType);
      headers.set("Content-Disposition", "inline");
    } else {
      headers.set("Content-Type", "application/octet-stream");
      headers.set("Content-Disposition", "attachment");
    }
    headers.set("X-Content-Type-Options", "nosniff");
    // A members-only image must never enter a shared cache, or a cached copy
    // could be served to a viewer the gate just denied.
    headers.set(
      "Cache-Control",
      restricted ? "private, no-store" : "public, max-age=60, must-revalidate"
    );
    headers.set("Accept-Ranges", "bytes");
    if (response.ContentLength) {
      headers.set("Content-Length", response.ContentLength.toString());
    }

    return new NextResponse(response.Body.transformToWebStream(), { headers });
  } catch {
    return new NextResponse("Avatar not found", { status: 404 });
  }
}
