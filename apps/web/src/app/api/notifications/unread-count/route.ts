import type { NotificationCountInfo } from "@asm/db";
import {
  communityNotificationVisibilityWhere,
  and,
  prisma,
  unreadNotificationCache,
} from "@asm/db";

import { readViewer } from "@/lib/auth/read-viewer";

export async function GET() {
  const user = await readViewer();
  if (user instanceof Response) {
    return user;
  }
  const userId = user.id;

  // The worker keeps a near-instant unread counter in Redis. If it has never
  // been seeded, fall back to a direct DB count and seed the counter so
  // subsequent worker increments build on the correct baseline.
  const cached = await unreadNotificationCache.get(userId);
  if (cached !== null) {
    return Response.json({
      unreadCount: cached,
    } satisfies NotificationCountInfo);
  }

  const unreadResult = await prisma.orm.public.Notifications.where(
    (notification) =>
      and(notification.read.eq(false), notification.recipientId.eq(userId))
  )
    .where(communityNotificationVisibilityWhere(userId))
    .aggregate((aggregate) => ({ count: aggregate.count() }));
  const unreadCount = unreadResult.count;

  if (unreadCount > 0) {
    await unreadNotificationCache.increment(userId, unreadCount);
  }

  return Response.json({ unreadCount } satisfies NotificationCountInfo);
}
