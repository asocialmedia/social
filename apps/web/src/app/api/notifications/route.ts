import {
  and,
  readNetworkPreferences,
  or,
  communityNotificationVisibilityWhere,
  getNotificationDataQuery,
  getCommunityChatMessage,
  mapNotificationData,
  prisma,
} from "@asm/db";
import type { NotificationData, NotificationsPage } from "@asm/db";
import { excerpt } from "@asm/notifications/shared";
import type { NextRequest } from "next/server";

import { getSessionFromApi } from "@/lib/auth/session";

// Chat rooms have additional membership and thread permissions. A removed
// message or a closed room must never break the rest of the inbox.
async function withChatPreview(
  row: NotificationData
): Promise<NotificationData> {
  const roomId = row.threadId ?? row.channelId;
  if (row.type !== "COMMUNITY_CHAT" || !roomId || !row.chatMessageId) {
    return row;
  }
  const message = await getCommunityChatMessage({
    messageId: row.chatMessageId,
    roomId,
    userId: row.recipientId,
  }).catch(() => null);
  if (
    !message?.payload ||
    message.deletedAt ||
    message.senderId !== row.issuerId
  ) {
    return row;
  }
  const { payload } = message;
  const text =
    excerpt(
      "content" in payload && typeof payload.content === "string"
        ? payload.content
        : ""
    ) || (payload.type === "post" ? "Shared a post" : "Shared an attachment");
  return { ...row, preview: { text } };
}

export async function GET(req: NextRequest) {
  try {
    const cursor = req.nextUrl.searchParams.get("cursor") || undefined;
    const type = req.nextUrl.searchParams.get("type");
    const includeMembership =
      req.nextUrl.searchParams.get("membership") === "1";
    const pageSize = 10;
    const session = await getSessionFromApi();
    if (!session?.user) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }
    const userId = session.user.id;
    const policy = await readNetworkPreferences(userId);
    let notificationQuery = getNotificationDataQuery(prisma.orm)
      .where(communityNotificationVisibilityWhere(userId))
      .where((notification) =>
        and(
          notification.recipientId.eq(userId),
          ...(policy.preferences.showExplicitContent
            ? []
            : [
                notification.community.none((community) =>
                  community.mature.eq(true)
                ),
                notification.post.none((post) =>
                  or(
                    post.explicitContent.eq(true),
                    post.community.some((community) =>
                      community.mature.eq(true)
                    )
                  )
                ),
              ]),
          ...(includeMembership
            ? []
            : [
                notification._type.neq("COMMUNITY_JOIN_REQUEST"),
                notification._type.neq("COMMUNITY_JOIN_APPROVED"),
                notification._type.neq("COMMUNITY_JOIN_DECLINED"),
              ]),
          ...(type === "mentions" ? [notification._type.eq("MENTION")] : [])
        )
      )
      .orderBy((notification) => notification.createdAt.desc())
      .limit(pageSize + 1);
    if (cursor) {
      // Prisma 8 cursors are keyset seeks built from the values passed in, so
      // every orderBy column needs one: the anchor's createdAt is read back
      // here because the page cursor only carries a notification id. The seek is
      // exclusive, so no .offset(1) hop is needed.
      const anchor = await prisma.orm.public.Notifications.select("createdAt")
        .where({ id: cursor, recipientId: userId })
        .first();
      if (anchor) {
        notificationQuery = notificationQuery.cursor({
          createdAt: anchor.createdAt,
          id: cursor,
        });
      }
    }
    const notifications = await notificationQuery
      .all()
      .then((rows) => rows.map(mapNotificationData));
    const nextCursor =
      notifications.length > pageSize && notifications[pageSize - 1]
        ? notifications[pageSize - 1].id
        : null;
    const data: NotificationsPage = {
      nextCursor,
      notifications: await Promise.all(
        notifications.slice(0, pageSize).map(withChatPreview)
      ),
    };
    return Response.json(data, {
      headers: { "cache-control": "private, no-store", vary: "Cookie" },
    });
  } catch (error) {
    console.error(error);
    return Response.json({ error: "Internal server error" }, { status: 500 });
  }
}
