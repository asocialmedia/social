import type { ConversationListItem } from "@/features/messages/lib/client";

// Only preview the exact incoming message the service authorized. An unread
// count on its own does not authorize a different message in the same chat.
export function previewCandidate(
  items: ConversationListItem[],
  id: string,
  viewerId: string
) {
  const row = items.find((item) => item.lastMessage?.id === id);
  const message = row?.lastMessage;
  if (
    !row ||
    !message ||
    row.unreadCount <= 0 ||
    message.deletedAt ||
    message.expiresAt ||
    message.senderId === viewerId
  ) {
    return null;
  }
  const { conversation } = row;
  const mine = conversation.members.find(
    (member) => member.userId === viewerId
  );
  const sender = conversation.members.find(
    (member) => member.userId === message.senderId
  )?.user;
  if (
    !mine ||
    !sender ||
    mine.mutedAt ||
    mine.leftAt ||
    (mine.lastReadAt &&
      new Date(mine.lastReadAt) >= new Date(message.createdAt))
  ) {
    return null;
  }
  return { conversation, message, sender };
}
