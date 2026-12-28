import {
  unreadNotificationCache,
  setExternalBlock,
  toPrismaDateTime,
  fromPrismaDateTime,
  or,
  followerInfoCache,
  invalidateAuraSignals,
  invalidateFypProfile,
  and,
  prisma,
} from "@asm/db";
import { mastodonAuthorId } from "@asm/protocols/discovery";

import { getSessionFromApi } from "@/lib/auth/session";
import { parseJsonBody } from "@/lib/messages/server";
import { lockRelationship, removeFollow } from "@/lib/moderation/relationships";
import { notifyMastodonChange } from "@/lib/protocols/mastodon-sync";
import { invalidateDiscoverySuggestions } from "@/lib/recommendations/suggestion-version";
import { suggestedUsersCache } from "@/lib/users/suggested-users-cache";

// Hard cap so an unbounded block list can never balloon a response.
const BLOCK_LIST_LIMIT = 100;

export async function GET(request?: Request) {
  const session = await getSessionFromApi();
  const user = session?.user;
  if (!user) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  const params = request ? new URL(request.url).searchParams : null;
  const cursor = params?.get("cursor");
  const q = params?.get("q")?.trim().slice(0, 80);
  if (params?.get("network") === "bluesky") {
    const rows = await prisma.orm.public.ExternalBlocks.where((row) =>
      and(
        row.userId.eq(user.id),
        ...(cursor ? [row.authorDid.gt(cursor)] : []),
        ...(q ? [row.authorDid.ilike(`%${q}%`)] : [])
      )
    )
      .orderBy((row) => row.authorDid.asc())
      .limit(BLOCK_LIST_LIMIT + 1)
      .all();
    return Response.json(
      {
        cursor:
          rows.length > BLOCK_LIST_LIMIT
            ? rows[BLOCK_LIST_LIMIT - 1]?.authorDid
            : null,
        blockedUsers: rows.slice(0, BLOCK_LIST_LIMIT).map((row) => ({
          id: row.authorDid,
          username: row.authorDid,
          displayName: mastodonAuthorId.safeParse(row.authorDid).success
            ? "Mastodon"
            : "Bluesky",
          blockedAt: fromPrismaDateTime(row.createdAt).toISOString(),
        })),
      },
      { headers: { "Cache-Control": "private, no-store" } }
    );
  }
  const boundary = cursor
    ? await prisma.orm.public.Blocks.where({
        blockerId: user.id,
        blockedId: cursor,
      }).first()
    : null;
  const blocks = await prisma.orm.public.Blocks.select(
    "blockerId",
    "blockedId",
    "createdAt"
  )
    .include("blocked", (blocked) =>
      blocked.select("avatarUrl", "displayName", "id", "username")
    )
    .where((block) =>
      and(
        block.blockerId.eq(user.id),
        ...(boundary
          ? [
              or(
                block.createdAt.lt(boundary.createdAt),
                and(
                  block.createdAt.eq(boundary.createdAt),
                  block.blockedId.lt(boundary.blockedId)
                )
              ),
            ]
          : []),
        ...(q
          ? [
              block.blocked.some((account) =>
                or(
                  account.username.ilike(`%${q}%`),
                  account.displayName.ilike(`%${q}%`)
                )
              ),
            ]
          : [])
      )
    )
    .orderBy([
      (block) => block.createdAt.desc(),
      (block) => block.blockedId.desc(),
    ])
    .limit(BLOCK_LIST_LIMIT + 1)
    .all();

  return Response.json(
    {
      cursor:
        blocks.length > BLOCK_LIST_LIMIT
          ? blocks[BLOCK_LIST_LIMIT - 1]?.blockedId
          : null,
      blockedUsers: blocks.slice(0, BLOCK_LIST_LIMIT).map((block) => ({
        ...block.blocked,
        blockedAt: fromPrismaDateTime(block.createdAt).toISOString(),
      })),
    },
    { headers: { "Cache-Control": "private, no-store" } }
  );
}

export async function POST(request: Request) {
  const session = await getSessionFromApi();
  const user = session?.user;
  if (!user) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  const parsed = await parseJsonBody(request);
  const body = parsed as { userId?: string } | null;
  const blockedId = body?.userId;
  if (typeof blockedId !== "string" || blockedId.length === 0) {
    return Response.json({ error: "userId is required" }, { status: 400 });
  }
  if (mastodonAuthorId.safeParse(blockedId).success) {
    await setExternalBlock(user.id, blockedId, true);
    await notifyMastodonChange(user.id);
    return Response.json({ ok: true });
  }
  if (blockedId.startsWith("did:")) {
    if (!/^did:(?:plc|web):[A-Za-z0-9._:%-]{1,248}$/u.test(blockedId)) {
      return Response.json({ error: "Invalid DID" }, { status: 400 });
    }
    await setExternalBlock(user.id, blockedId, true);
    return Response.json({ ok: true });
  }
  if (blockedId === user.id) {
    return Response.json({ error: "Cannot block yourself" }, { status: 400 });
  }

  const target = await prisma.orm.public.Users.select("id")
    .where({ id: blockedId })
    .first();
  if (!target) {
    return Response.json({ error: "User not found" }, { status: 404 });
  }

  await prisma.transaction(async (tx) => {
    await lockRelationship(tx, user.id, blockedId);
    const existing = await tx.orm.public.Blocks.where({
      blockerId: user.id,
      blockedId,
    }).first();
    if (!existing) {
      await tx.orm.public.Blocks.create({
        createdAt: toPrismaDateTime(new Date()),
        blockedId,
        blockerId: user.id,
      });
    }
    await removeFollow(tx, user.id, blockedId);
    await removeFollow(tx, blockedId, user.id);
    if (!existing) {
      const pairKey = [user.id, blockedId].toSorted().join(":");
      const conversation = await tx.orm.public.MessageConversations.select("id")
        .where({ pairKey })
        .first();
      if (!conversation) {
        return;
      }
      await tx.orm.public.MessageConversationKeys.where((key) =>
        and(
          key.conversationId.eq(conversation.id),
          key.ownerUserId.eq(blockedId)
        )
      ).deleteFirst();
    }
  });
  await Promise.allSettled([
    invalidateAuraSignals([user.id, blockedId]),
    ...[user.id, blockedId].flatMap((id) => [
      unreadNotificationCache.reset(id),
      followerInfoCache.invalidate(id),
      invalidateFypProfile(id),
      invalidateDiscoverySuggestions(id),
      suggestedUsersCache.invalidate(id),
    ]),
  ]);
  return Response.json({ ok: true }, { status: 201 });
}
