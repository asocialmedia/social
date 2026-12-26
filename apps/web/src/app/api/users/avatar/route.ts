import {
  avatarCache,
  fromPrismaDateTime,
  getPrivateUserQuery,
  prisma,
  profileProxyUrl,
  promoteProfileDerivative,
  purgeSupersededProfileMedia,
} from "@asm/db";
import { connection, NextResponse } from "next/server";

import { getSessionFromApi } from "@/lib/auth/session";
import { deleteAvatar } from "@/lib/media/object-storage";

// Avatar uploads go through the media pipeline (presigned PUT -> quarantine ->
// ClamAV scan -> publish) and arrive here as finished Media rows. Linking only
// accepts READY rows so an avatar can never point at unscanned bytes. Legacy
// avatars live under avatars/{userId}/... and keep serving unchanged.
function isOwnedLegacyAvatarKey(userId: string, key: string): boolean {
  return key.startsWith(`avatars/${userId}/`);
}

// Only keys inside the caller's own legacy namespace may ever be deleted, and
// only when no Media row owns the object: pipeline originals are
// content-addressed and their rows stay addressable after unlinking.
async function deletableLegacyAvatarKey(
  userId: string,
  avatarMediaId: string | null,
  avatarKey: string | null
): Promise<string | null> {
  if (!avatarKey || !isOwnedLegacyAvatarKey(userId, avatarKey)) {
    return null;
  }
  if (avatarMediaId) {
    const media = await prisma.orm.public.PostMedia.select("id")
      .where({ id: avatarMediaId })
      .first();
    // The Media row is gone (reaped): its orphaned object can go too.
    return media ? null : avatarKey;
  }
  return avatarKey;
}

export async function POST(request: Request) {
  try {
    const session = await getSessionFromApi();
    const user = session?.user;
    if (!user) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }
    const userId = user.id;

    let payload: { mediaId?: unknown };
    try {
      payload = (await request.json()) as { mediaId?: unknown };
    } catch {
      return Response.json({ error: "Invalid JSON body" }, { status: 400 });
    }
    if (
      !payload.mediaId ||
      typeof payload.mediaId !== "string" ||
      payload.mediaId.length > 64
    ) {
      return Response.json({ error: "mediaId is required" }, { status: 400 });
    }

    const media = await prisma.orm.public.PostMedia.select(
      "id",
      "key",
      "publishedKey",
      "status",
      "_type",
      "userId"
    )
      .where({ id: payload.mediaId })
      .first();
    if (!media || media.userId !== userId) {
      // Deliberately opaque about other users' rows.
      return Response.json({ error: "Media not found" }, { status: 404 });
    }
    if (media.status !== "READY") {
      return Response.json(
        { error: "Avatar upload is not ready yet" },
        { status: 409 }
      );
    }
    if (media._type !== "IMAGE") {
      return Response.json(
        { error: "Only images can be used as an avatar" },
        { status: 415 }
      );
    }

    const currentUser = await prisma.orm.public.Users.select(
      "avatarKey",
      "avatarMediaId"
    )
      .where({ id: userId })
      .first();

    // Serving flows through /api/users/avatar/{userId}/image exactly as for
    // legacy uploads; storing the published original key there keeps GIFs
    // animated while derivative URLs stay available via /api/media/{id}.
    // The URL carries a hash of the serving key: proxy responses cache for a
    // year, so a new key must produce a new URL or browsers show stale bytes.
    const avatarKey = media.publishedKey ?? media.key;
    const avatarUrl = profileProxyUrl("avatar", userId, avatarKey);

    await prisma.orm.public.Users.where({ id: userId }).updateFirst({
      avatarKey,
      avatarMediaId: media.id,
      avatarUrl,
    });

    await avatarCache.set(userId, {
      key: avatarKey,
      updatedAt: new Date().toISOString(),
      url: avatarUrl,
    });

    // Best-effort removal of the replaced legacy avatar object. Superseded
    // pipeline avatars are handed to the cleanup worker instead: the delayed
    // job reaps objects + row unless the media got re-linked in the meantime
    // (avatarOf guards it).
    const previousMediaId =
      currentUser?.avatarMediaId && currentUser.avatarMediaId !== media.id
        ? currentUser.avatarMediaId
        : null;
    const oldLegacyKey = await deletableLegacyAvatarKey(
      userId,
      currentUser?.avatarMediaId ?? null,
      currentUser?.avatarKey ?? null
    );
    if (oldLegacyKey && oldLegacyKey !== avatarKey) {
      try {
        await deleteAvatar(oldLegacyKey);
      } catch (deleteError) {
        console.error("Failed to delete old avatar:", deleteError);
      }
    }
    if (previousMediaId) {
      try {
        await purgeSupersededProfileMedia(previousMediaId, userId);
      } catch (cleanupError) {
        console.error("Failed to delete old avatar media:", cleanupError);
      }
    }

    // Promotion race cover: derivatives may have committed before the link
    // landed, in which case the process stage's promotion call saw no link
    // yet. Running it here (best-effort) swaps static avatars to their
    // optimized derivative immediately when that happened.
    try {
      await promoteProfileDerivative(media.id, "avatar");
    } catch (promoteError) {
      console.error("Failed to promote avatar derivative:", promoteError);
    }

    return NextResponse.json({ avatar: { key: avatarKey, url: avatarUrl } });
  } catch (error) {
    console.error("Avatar update error:", error);
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : "Failed to update avatar",
      },
      { status: 500 }
    );
  }
}

export async function DELETE() {
  try {
    const session = await getSessionFromApi();
    const user = session?.user;
    if (!user) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }
    const userId = user.id;

    const currentUser = await prisma.orm.public.Users.select(
      "avatarKey",
      "avatarMediaId"
    )
      .where({ id: userId })
      .first();

    // Clear the references first; if that fails, the avatar stays intact.
    await prisma.orm.public.Users.where({ id: userId }).updateFirst({
      avatarKey: null,
      avatarMediaId: null,
      avatarUrl: null,
    });
    const updatedUser = await getPrivateUserQuery(prisma.orm, userId)
      .where({ id: userId })
      .first();
    if (!updatedUser) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    await avatarCache.del(userId);

    // Best-effort removal of the underlying object (legacy uploads only).
    // Unlinked pipeline avatars go through the cleanup worker, which refunds
    // quota and deletes objects + row once nothing references them.
    const legacyKey = await deletableLegacyAvatarKey(
      userId,
      currentUser?.avatarMediaId ?? null,
      currentUser?.avatarKey ?? null
    );
    if (legacyKey) {
      try {
        await deleteAvatar(legacyKey);
      } catch (error) {
        console.error("Failed to delete avatar object:", error);
      }
    } else if (currentUser?.avatarMediaId) {
      try {
        await purgeSupersededProfileMedia(currentUser.avatarMediaId, userId);
      } catch (error) {
        console.error("Failed to delete avatar media:", error);
      }
    }

    return NextResponse.json({
      success: true,
      user: {
        ...updatedUser,
        createdAt: fromPrismaDateTime(updatedUser.createdAt),
      },
    });
  } catch (error) {
    console.error("Avatar deletion error:", error);
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : "Failed to delete avatar",
      },
      { status: 500 }
    );
  }
}

export async function GET(request: Request) {
  // Avatar metadata is per-user and time-stamped, so this stays request-bound.
  // The claim also keeps the Prisma/Redis reads out of the prerender: Prisma 8
  // stamps each query with a crypto.randomUUID() plan id, and Cache Components
  // fails a prerender that touches an uncached value.
  await connection();

  try {
    const url = new URL(request.url);
    const userId = url.searchParams.get("userId");

    if (!userId) {
      return NextResponse.json(
        { error: "userId is required" },
        { status: 400 }
      );
    }
    const cachedAvatar = await avatarCache.get(userId);
    if (cachedAvatar) {
      return NextResponse.json(cachedAvatar);
    }
    const user = await prisma.orm.public.Users.select("avatarKey", "avatarUrl")
      .where({ id: userId })
      .first();

    if (!user?.avatarUrl || !user.avatarKey) {
      return new NextResponse("Avatar not found", { status: 404 });
    }

    await avatarCache.set(userId, {
      key: user.avatarKey,
      updatedAt: new Date().toISOString(),
      url: user.avatarUrl,
    });

    return NextResponse.json({
      key: user.avatarKey,
      url: user.avatarUrl,
    });
  } catch (error) {
    console.error("Error fetching avatar:", error);
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : "Failed to fetch avatar",
      },
      { status: 500 }
    );
  }
}
