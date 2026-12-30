// Native notification data layer. Mirrors web's notifications client:
// cursor-paged feed (All / Mentions), the unread count, mark-all-read and
// batch dismiss. Pure + injectable like feed-api.ts (cookie, apiBase and
// baseFetch come from the caller), and the row shapes come straight from
// @asm/notifications/shared so grouping and copy match web exactly.

import type {
  GroupedNotification,
  NotificationRecord,
  NotificationPreview,
} from "@asm/notifications/shared";
import {
  groupNotifications,
  isNotificationType,
} from "@asm/notifications/shared";

import type { ApiCallOptions } from "@/features/feed/lib/feed-api";
import { FeedApiError } from "@/features/feed/lib/feed-api";
import { withAuthHeaders } from "@/lib/network/auth-headers";
import { getWithTimeout } from "@/lib/network/http-get";

export { groupNotifications } from "@asm/notifications/shared";

// The native row narrows createdAt to an ISO string (JSON never carries a
// Date), which lets the presenter and date formatter work without a union.
export type NotificationItem = Omit<NotificationRecord, "createdAt"> & {
  createdAt: string;
};
export type GroupedNotificationItem = GroupedNotification<NotificationItem>;

export type NotificationTab = "all" | "mentions";

export interface NotificationsPage {
  nextCursor: string | null;
  notifications: NotificationItem[];
}

function callNotificationsApi(
  path: string,
  options: ApiCallOptions & { body?: string; method?: string }
): Promise<Response> {
  const baseFetch = options.baseFetch ?? fetch;
  const headers = withAuthHeaders({}, options.cookie);
  if (options.body !== undefined) {
    headers["content-type"] = "application/json";
  }
  const request = {
    body: options.body,
    headers,
    method: options.method ?? "GET",
  } satisfies RequestInit;
  return (options.method ?? "GET").toUpperCase() === "GET"
    ? getWithTimeout(`${options.apiBase}${path}`, request, {
        baseFetch,
        timeoutMs: options.timeoutMs,
      })
    : baseFetch(`${options.apiBase}${path}`, request);
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return (await response.json()) as unknown;
  } catch {
    return null;
  }
}

function normalizeCreatedAt(value: unknown): string {
  if (typeof value === "string") {
    return value;
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  return new Date().toISOString();
}

// The server sends the full Prisma row (with issuer/post/community/comment
// includes) over JSON. Dates arrive as ISO strings and `type` as a string;
// this narrows both so a malformed row is dropped instead of crashing a render.
function parseNotification(raw: unknown): NotificationItem | null {
  if (typeof raw !== "object" || raw === null) {
    return null;
  }
  const row = raw as Record<string, unknown>;
  if (
    typeof row.id !== "string" ||
    !isNotificationType(row.type) ||
    typeof row.recipientId !== "string"
  ) {
    return null;
  }
  const { issuer } = row;
  if (typeof issuer !== "object" || issuer === null) {
    return null;
  }
  const issuerRow = issuer as Record<string, unknown>;
  if (typeof issuerRow.id !== "string") {
    return null;
  }

  return {
    comment: parseComment(row.comment),
    commentId: typeof row.commentId === "string" ? row.commentId : null,
    community: parseCommunity(row.community),
    communityId: typeof row.communityId === "string" ? row.communityId : null,
    // The den a message notification names, and nothing else about it: the
    // name is the copy, the id is the tap target. The roster is never on the
    // row, so there is nothing here to parse or to leak.
    conversation: parseConversation(row.conversation),
    conversationId:
      typeof row.conversationId === "string" ? row.conversationId : null,
    count: typeof row.count === "number" ? row.count : 1,
    createdAt: normalizeCreatedAt(row.createdAt),
    id: row.id,
    issuer: {
      avatarUrl: stringOrNull(issuerRow.avatarUrl),
      displayName: stringOrNull(issuerRow.displayName),
      id: issuerRow.id,
      username: stringOrNull(issuerRow.username),
    },
    issuerId: typeof row.issuerId === "string" ? row.issuerId : issuerRow.id,
    channelId: stringOrNull(row.channelId),
    threadId: stringOrNull(row.threadId),
    chatMessageId: stringOrNull(row.chatMessageId),
    safetyCaseId: stringOrNull(row.safetyCaseId),
    membershipRequestId: stringOrNull(row.membershipRequestId),
    post: parsePost(row.post),
    preview: parsePreview(row.preview),
    postId: typeof row.postId === "string" ? row.postId : null,
    read: Boolean(row.read),
    recipientId: row.recipientId,
    type: row.type,
  };
}

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function parseConversation(raw: unknown): NotificationItem["conversation"] {
  if (typeof raw !== "object" || raw === null) {
    return null;
  }
  const row = raw as Record<string, unknown>;
  if (typeof row.id !== "string") {
    return null;
  }
  return { id: row.id, name: stringOrNull(row.name) };
}

function parseComment(raw: unknown): NotificationItem["comment"] {
  if (typeof raw !== "object" || raw === null) {
    return null;
  }
  const row = raw as Record<string, unknown>;
  if (typeof row.id !== "string") {
    return null;
  }
  const parent =
    typeof row.parent === "object" && row.parent !== null
      ? {
          userId:
            stringOrNull((row.parent as Record<string, unknown>).userId) ?? "",
        }
      : null;
  return {
    id: row.id,
    parent,
    parentId: typeof row.parentId === "string" ? row.parentId : null,
  };
}

function parseCommunity(raw: unknown): NotificationItem["community"] {
  if (typeof raw !== "object" || raw === null) {
    return null;
  }
  const row = raw as Record<string, unknown>;
  if (typeof row.id !== "string" || typeof row.slug !== "string") {
    return null;
  }
  return {
    accentColor: stringOrNull(row.accentColor),
    id: row.id,
    name: typeof row.name === "string" ? row.name : row.slug,
    slug: row.slug,
  };
}

function parsePreview(raw: unknown): NotificationPreview | undefined | null {
  if (raw === undefined) {
    return undefined;
  }
  if (!raw || typeof raw !== "object") {
    return null;
  }
  const { text, media } = raw as Record<string, unknown>;
  if (typeof text !== "string") {
    return null;
  }
  if (media && typeof media === "object") {
    const { id, type, count, alt } = media as Record<string, unknown>;
    if (
      typeof id === "string" &&
      typeof count === "number" &&
      Number.isSafeInteger(count) &&
      count > 0 &&
      (type === "IMAGE" ||
        type === "VIDEO" ||
        type === "AUDIO" ||
        type === "DOCUMENT")
    ) {
      return {
        text,
        media: {
          id,
          type,
          count,
          alt: typeof alt === "string" ? alt : undefined,
        },
      };
    }
  }
  return text ? { text } : null;
}

function parsePost(raw: unknown): NotificationItem["post"] {
  if (typeof raw !== "object" || raw === null) {
    return null;
  }
  const row = raw as Record<string, unknown>;
  if (typeof row.id !== "string") {
    return null;
  }
  const community =
    typeof row.community === "object" && row.community !== null
      ? {
          slug:
            stringOrNull((row.community as Record<string, unknown>).slug) ?? "",
        }
      : null;
  return {
    community,
    content: stringOrNull(row.content),
    id: row.id,
    isGust: Boolean(row.isGust),
    parentPostId: stringOrNull(row.parentPostId),
  };
}

function parseNotificationsPage(payload: unknown): NotificationsPage {
  const page = (payload ?? {}) as {
    nextCursor?: unknown;
    notifications?: unknown;
  };
  const notifications = Array.isArray(page.notifications)
    ? page.notifications
        .map((raw) => parseNotification(raw))
        .filter((item): item is NotificationItem => item !== null)
    : [];
  return {
    nextCursor: typeof page.nextCursor === "string" ? page.nextCursor : null,
    notifications,
  };
}

// One cursor page of notifications, filtered by tab.
export async function fetchNotificationsPage(
  tab: NotificationTab,
  cursor: string | null,
  options: ApiCallOptions
): Promise<NotificationsPage> {
  const params = new URLSearchParams({ membership: "1", type: tab });
  if (cursor) {
    params.set("cursor", cursor);
  }
  const response = await callNotificationsApi(
    `/api/notifications?${params.toString()}`,
    options
  );
  if (!response.ok) {
    throw new FeedApiError(
      `Notifications request failed (${response.status})`,
      response.status
    );
  }
  return parseNotificationsPage(await readJson(response));
}

// Groups the flattened pages exactly as web does.
export function groupFetchedNotifications(
  items: NotificationItem[]
): GroupedNotificationItem[] {
  return groupNotifications(items);
}

export async function fetchUnreadCount(
  options: ApiCallOptions
): Promise<number> {
  const response = await callNotificationsApi(
    "/api/notifications/unread-count",
    options
  );
  if (!response.ok) {
    throw new FeedApiError(
      `Unread count request failed (${response.status})`,
      response.status
    );
  }
  const payload = (await readJson(response)) as {
    unreadCount?: unknown;
  } | null;
  return typeof payload?.unreadCount === "number" ? payload.unreadCount : 0;
}

// Marks every notification read. Idempotent.
export async function markAllNotificationsRead(
  options: ApiCallOptions
): Promise<void> {
  const response = await callNotificationsApi(
    "/api/notifications/mark-as-read",
    {
      ...options,
      method: "PATCH",
    }
  );
  if (!response.ok) {
    throw new FeedApiError(
      `Mark-as-read failed (${response.status})`,
      response.status
    );
  }
}

// Deletes one notification (or a grouped set via comma-separated ids).
export async function dismissNotifications(
  ids: string[],
  options: ApiCallOptions
): Promise<void> {
  if (ids.length === 0) {
    return;
  }
  const response = await callNotificationsApi(
    `/api/notifications/${ids.map(encodeURIComponent).join(",")}`,
    { ...options, method: "DELETE" }
  );
  if (!response.ok) {
    throw new FeedApiError(
      `Dismiss failed (${response.status})`,
      response.status
    );
  }
}
