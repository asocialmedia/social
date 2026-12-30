import {
  unreadNotificationCache,
  consumeRateLimit,
  setExternalBlock,
  and,
  prisma,
} from "@asm/db";
import { mastodonAuthorId } from "@asm/protocols/discovery";

import { readViewer } from "@/lib/auth/read-viewer";
import { lockRelationship } from "@/lib/moderation/relationships";
import { notifyMastodonChange } from "@/lib/protocols/mastodon-sync";

export async function GET(
  _request: Request,
  ctx: { params: Promise<{ userId: string }> }
) {
  const user = await readViewer();
  if (user instanceof Response) {
    return user;
  }
  const viewer = user.id;
  const limit = await consumeRateLimit({
    bucket: "outgoing-block-state",
    identifier: viewer,
    limit: 120,
    windowSeconds: 60,
  });
  if (!limit.allowed) {
    return Response.json(
      { error: "Too many requests" },
      {
        status: 429,
        headers: { "Retry-After": String(limit.retryAfterSeconds) },
      }
    );
  }
  const { userId } = await ctx.params;
  const db = prisma.orm.public;
  const outgoing =
    userId.startsWith("did:") || mastodonAuthorId.safeParse(userId).success
      ? await db.ExternalBlocks.select("createdAt")
          .where({ userId: viewer, authorDid: userId })
          .first()
      : await db.Blocks.select("createdAt")
          .where({ blockerId: viewer, blockedId: userId })
          .first();
  return Response.json(
    { blocked: Boolean(outgoing) },
    { headers: { "Cache-Control": "private, no-store" } }
  );
}
export async function DELETE(
  _request: Request,
  ctx: { params: Promise<{ userId: string }> }
) {
  const user = await readViewer();
  if (user instanceof Response) {
    return user;
  }

  const { userId } = await ctx.params;
  if (userId.startsWith("did:") || mastodonAuthorId.safeParse(userId).success) {
    await setExternalBlock(user.id, userId, false);
    if (userId.startsWith("https://")) {
      await notifyMastodonChange(user.id);
    }
    return Response.json({ ok: true });
  }
  await prisma.transaction(async (tx) => {
    await lockRelationship(tx, user.id, userId);
    await tx.orm.public.Blocks.where((block) =>
      and(block.blockedId.eq(userId), block.blockerId.eq(user.id))
    ).deleteAndCount();
  });
  await Promise.allSettled(
    [user.id, userId].map((id) => unreadNotificationCache.reset(id))
  );
  return Response.json({ ok: true });
}
