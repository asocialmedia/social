import { and, fromPrismaDateTime, prisma, toPrismaDateTime } from "@asm/db";
import { shareScore } from "@asm/messages";

// Only reorder the caller's authorized list. Never add a destination from history.
export async function orderShareDestinations<T>(
  items: T[],
  viewer: string,
  level: "community" | "channel",
  idOf: (item: T) => string
): Promise<T[]> {
  if (!viewer || items.length < 2) {
    return items;
  }
  const now = Date.now();
  const cutoff = toPrismaDateTime(new Date(now - 30 * 86_400_000));
  try {
    // Bound the sender/time index scan even for prolific accounts.
    const recent = await prisma.orm.public.CommunityChatMessages.select(
      "roomId",
      "createdAt"
    )
      .include("room", (room) =>
        room.select("kind", "communityId", "archived", "locked")
      )
      .where((message) =>
        and(
          message.senderId.eq(viewer),
          message.createdAt.gte(cutoff),
          message.deletedAt.isNull()
        )
      )
      .orderBy((message) => message.createdAt.desc())
      .limit(250)
      .all();
    const activity = new Map<string, { sent: number; last: number }>();
    for (const message of recent) {
      const { room } = message;
      if (!room || room.kind !== "CHANNEL" || room.archived || room.locked) {
        continue;
      }
      const id = level === "channel" ? message.roomId : room.communityId;
      const entry = activity.get(id) ?? {
        sent: 0,
        last: fromPrismaDateTime(message.createdAt).getTime(),
      };
      entry.sent += 1;
      activity.set(id, entry);
    }
    const scored = items.map((item) => {
      const entry = activity.get(idOf(item));
      return {
        item,
        score: entry ? shareScore(entry.sent, entry.last, now) : 0,
      };
    });
    return scored.toSorted((a, b) => b.score - a.score).map((row) => row.item);
  } catch {
    // Ranking is optional. A failed activity lookup must not break sharing.
    return items;
  }
}
