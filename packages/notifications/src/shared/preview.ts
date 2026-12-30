import type { NotificationPreview, NotificationRecord } from "./types";

const mediaNames = {
  IMAGE: "Photo",
  VIDEO: "Video",
  AUDIO: "Audio",
  DOCUMENT: "Document",
};

export function excerpt(value: string | null | undefined, limit = 180) {
  const line = value?.replaceAll(/\s+/g, " ").trim() ?? "";
  if (line.length <= limit) {
    return line;
  }
  const characters = [...line];
  return characters.length > limit
    ? `${characters
        .slice(0, limit - 1)
        .join("")
        .trimEnd()}…`
    : line;
}

export function mediaLabel(media: NonNullable<NotificationPreview["media"]>) {
  return media.count > 1
    ? `${mediaNames[media.type]} +${media.count - 1}`
    : mediaNames[media.type];
}

export function previewImagePath(
  media?: NotificationPreview["media"],
  expanded = false
) {
  if (!media || !/^[\w-]{1,128}$/.test(media.id)) {
    return null;
  }
  const path = `/api/media/${media.id}`;
  if (media.type === "VIDEO") {
    return `${path}?thumb=1`;
  }
  if (media.type !== "IMAGE") {
    return null;
  }
  return `${path}/v/${expanded ? "sm" : "thumb"}-webp.webp?d=4`;
}

export function notificationPreview(
  row: NotificationRecord
): NotificationPreview | null {
  // Never substitute the enclosing post for an eddie or an unrelated event.
  if (row.type === "COMMUNITY_CHAT") {
    return row.preview ?? null;
  }
  if (
    ![
      "COMMENT",
      "AMPLIFY",
      "MENTION",
      "REPLY",
      "TRANSCRIPTION",
      "PUBLISHED",
      "COMMUNITY_POST",
    ].includes(row.type) ||
    (row.type === "COMMUNITY_POST" && row.count > 1)
  ) {
    return null;
  }
  if (row.preview !== undefined) {
    return row.preview;
  }
  if (row.commentId || row.comment || row.type === "COMMENT") {
    return null;
  }
  const text = excerpt(row.post?.content);
  return text ? { text } : null;
}

// A Den receipt has no message id. Only quote the matching latest message
// from the current viewer's conversation list. Never retain a timed message.
export function matchesDenReceipt(
  row: NotificationRecord,
  viewerId: string,
  conversationId: string,
  last: {
    senderId: string;
    createdAt: Date | string;
    deletedAt?: Date | string | null;
    expiresAt?: Date | string | null;
  } | null
) {
  if (
    !last ||
    last.deletedAt ||
    last.expiresAt ||
    row.type !== "DEN_MESSAGE" ||
    row.recipientId !== viewerId ||
    row.issuerId !== last.senderId ||
    (row.conversationId ?? row.conversation?.id) !== conversationId
  ) {
    return false;
  }
  const age =
    new Date(row.createdAt).getTime() - new Date(last.createdAt).getTime();
  return age >= 0 && age <= 30_000;
}

// Match against one authorized list read, even when the inbox spans many Dens.
export function denPreviewItems<
  T extends {
    conversation: {
      id: string;
      type?: string;
      members: readonly {
        userId: string;
        leftAt?: Date | string | null;
        mutedAt?: Date | string | null;
      }[];
    };
    lastMessage: Parameters<typeof matchesDenReceipt>[3];
  },
>(rows: readonly NotificationRecord[], items: readonly T[], viewerId: string) {
  const receipts = new Map(
    rows
      .filter((r) => r.type === "DEN_MESSAGE")
      .map((row) => [row.conversationId ?? row.conversation?.id, row])
  );
  return items.filter(({ conversation, lastMessage }) => {
    const row = receipts.get(conversation.id);
    const member = conversation.members.find((m) => m.userId === viewerId);
    return (
      conversation.type === "DEN" &&
      member &&
      !member.leftAt &&
      !member.mutedAt &&
      row &&
      matchesDenReceipt(row, viewerId, conversation.id, lastMessage)
    );
  });
}
