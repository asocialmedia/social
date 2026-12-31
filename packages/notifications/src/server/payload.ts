// Pure push payload builders. No I/O, no Prisma, no transport: given a
// notification row this decides the title, body, destination path and tag that
// every transport (web push and native push) then carries. Keeping it pure
// means the copy is unit-tested once and cannot drift between platforms.

import { pushChannelForType } from "../shared/channels";
import type { PushChannelId } from "../shared/channels";
import {
  chatNotificationPath,
  postNotificationPath,
  safetyNotificationPath,
  notificationCommunitySlug,
  presentNotification,
} from "../shared/presenter";
import {
  excerpt,
  mediaLabel,
  previewImagePath,
  notificationPreview,
} from "../shared/preview";
import type { NotificationRecord, NotificationType } from "../shared/types";

export interface PushPayload {
  image?: string;
  focus?: string;
  body: string;
  // Root-relative web path. Native maps the path onto its own routes; web opens
  // it directly.
  path: string;
  // Collapse key: notifications for the same post/eddie replace each other in
  // the tray instead of stacking, matching the grouped feed rows.
  tag: string;
  title: string;
}

export type PushDelivery =
  | (NotificationRecord & { allowPublicPreview?: boolean })
  | { id: string; recipientId: string; payload: PushPayload };

export function notificationPath(notification: NotificationRecord): string {
  if (
    notification.type === "MODERATION" &&
    !notification.postId &&
    !notification.post
  ) {
    return safetyNotificationPath(notification.safetyCaseId);
  }
  switch (notification.type) {
    case "COMMUNITY_CHAT": {
      return chatNotificationPath(notification);
    }
    case "FOLLOW": {
      return notification.issuer.username
        ? `/users/${notification.issuer.username}`
        : "/notifications";
    }
    case "COMMUNITY_JOIN_APPROVED":
    case "COMMUNITY_JOIN_DECLINED": {
      return notification.community
        ? `/a/${encodeURIComponent(notification.community.slug)}`
        : "/notifications";
    }
    case "COMMUNITY_JOIN_REQUEST": {
      return notification.community
        ? `/a/${encodeURIComponent(notification.community.slug)}?requests=1`
        : "/notifications";
    }
    // The den thread. `c` is the conversation the web client selects, and it is
    // the same id the SSE channel is keyed on, so the tap lands on the live
    // thread rather than on the list.
    case "DEN_MESSAGE": {
      const conversationId =
        notification.conversation?.id ?? notification.conversationId;
      return conversationId
        ? `/messages?c=${encodeURIComponent(conversationId)}`
        : "/notifications";
    }
    // Nowhere to go. The recipient is not a member of the den this row is about,
    // so the thread is closed to them and there is nothing to open. The
    // notifications list is where the receipt belongs; a den's own address would
    // answer 404 for a tap that came from here.
    case "DEN_MEMBERSHIP_ENDED": {
      return "/notifications";
    }
    default: {
      return postNotificationPath(notification);
    }
  }
}

export function pushTag(notification: NotificationRecord): string {
  switch (notification.type) {
    case "FOLLOW": {
      return `follow:${notification.issuerId}`;
    }
    case "COMMUNITY_POST": {
      return `community:${notification.communityId ?? notification.postId ?? notification.id}`;
    }
    case "COMMUNITY_JOIN_REQUEST": {
      return `community_join_request:${notification.membershipRequestId ?? notification.id}`;
    }
    case "COMMENT":
    case "MENTION": {
      return `${notification.type.toLowerCase()}:${notification.commentId ?? notification.postId ?? notification.id}`;
    }
    case "COMMUNITY_CHAT": {
      return `chat:${notification.threadId ?? notification.channelId ?? notification.id}`;
    }
    case "AMPLIFY": {
      const entity = notification.commentId ?? notification.postId;
      return entity ? `amplify:${entity}` : `amplify:${notification.id}`;
    }
    // Per den, not per message: a busy room replaces its own tray entry
    // instead of stacking ninety-nine of them. The worker reads the row again
    // before it builds this, so a folded row's own count is what the body
    // reports.
    case "DEN_MESSAGE": {
      const conversationId =
        notification.conversation?.id ?? notification.conversationId;
      return conversationId
        ? `den:${conversationId}`
        : `den_message:${notification.id}`;
    }
    // One tray entry per row, not per den: these are the receipt for an event
    // that has already happened, and a second one is a second thing the reader
    // has to have seen. A removal and a dissolve by the same person inside one
    // hour are genuinely two pieces of news.
    case "DEN_MEMBERSHIP_ENDED": {
      return `den_membership_ended:${notification.id}`;
    }
    default: {
      return `${notification.type.toLowerCase()}:${notification.postId ?? notification.id}`;
    }
  }
}

// The persona notices (Zeph's publish receipt, moderation, transcription) are
// authored by the system account, whose display name would read oddly as a
// tray title, so they carry the product name instead.
const PRODUCT_TITLED: ReadonlySet<NotificationType> = new Set([
  "MODERATION",
  "PUBLISHED",
  "TRANSCRIPTION",
]);

function issuerName(notification: NotificationRecord): string {
  return (
    notification.issuer.displayName ?? notification.issuer.username ?? "Someone"
  );
}

// The Android channel a delivery posts to. A prebuilt payload is a direct
// message (apps/auth worker message-push), which belongs with messages.
export function pushChannelForDelivery(
  notification: PushDelivery
): PushChannelId {
  if ("payload" in notification) {
    return "asm-messages";
  }
  return pushChannelForType(notification.type);
}

export function buildPushPayload(notification: PushDelivery): PushPayload {
  if ("payload" in notification) {
    return notification.payload;
  }
  const { action } = presentNotification(notification);
  const community = notificationCommunitySlug(notification);
  // The action already names the community for a community post ("posted a new
  // fleet in a/anime"); only append it when it does not.
  const suffix =
    community && !action.includes("a/") ? ` in a/${community}` : "";
  // Only authenticated inboxes can show private content. An absent worker
  // decision (including an old job) never opts a row into a rich push.
  const preview =
    notification.allowPublicPreview && notification.type !== "COMMUNITY_CHAT"
      ? notificationPreview(notification)
      : null;
  const media = preview?.media;
  const detail = [media ? mediaLabel(media) : "", excerpt(preview?.text, 120)]
    .filter(Boolean)
    .join(" · ");
  // Comment attachments need a session. Neither Android nor a browser
  // notification may be given a signed URL or a storage key.
  const path =
    notification.commentId || notification.comment
      ? null
      : previewImagePath(media, true);
  const origin = URL.parse(process.env.APP_URL ?? "https://asocialmedia.cc");
  const image =
    path && origin?.protocol === "https:"
      ? new URL(path, origin.origin).href
      : undefined;
  return {
    ...(image ? { image } : {}),
    body: excerpt(`${action}${suffix}`, 110) + (detail ? `\n${detail}` : ""),
    path: notificationPath(notification),
    tag: pushTag(notification),
    title: PRODUCT_TITLED.has(notification.type)
      ? "asocialmedia"
      : excerpt(issuerName(notification), 60),
  };
}
