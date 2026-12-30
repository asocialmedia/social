import type { CommunityChatMessage } from "@asm/messages";

type Entry = Pick<CommunityChatMessage, "createdAt" | "senderId" | "deletedAt">;

export function chatGroup(message: Entry, older?: Entry) {
  const date = new Date(message.createdAt);
  const prior = older ? new Date(older.createdAt) : null;
  const startsDay = !prior || date.toDateString() !== prior.toDateString();
  const elapsed = prior ? date.getTime() - prior.getTime() : 0;
  const grouped = Boolean(
    !startsDay &&
    older &&
    !older.deletedAt &&
    !message.deletedAt &&
    older.senderId === message.senderId &&
    elapsed >= 0 &&
    elapsed < 300_000
  );
  return { startsDay, grouped };
}

export function chatDayLabel(iso: string, now = new Date()) {
  const date = new Date(iso);
  if (date.toDateString() === now.toDateString()) {
    return "Today";
  }
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (date.toDateString() === yesterday.toDateString()) {
    return "Yesterday";
  }
  return date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: date.getFullYear() === now.getFullYear() ? undefined : "numeric",
  });
}
