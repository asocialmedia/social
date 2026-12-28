import { replaceEqualDeep } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";

import type { ConversationDetailResponse } from "./client";
import {
  applyReceipt,
  EMPTY_WATERMARKS,
  mergeReceiptRoster,
} from "./message-receipts";
import type { ReceiptRoster } from "./message-receipts";
import type { MessageConversationMember } from "./types";

export function conversationDetailKey(
  conversationId: string,
  viewerId?: string
) {
  return ["message-conversation", conversationId, viewerId] as const;
}

function activeViewer(detail: ConversationDetailResponse, viewerId: string) {
  return detail.conversation.members.find(
    (member) => member.userId === viewerId && !member.leftAt
  );
}

function joinedAt(member: MessageConversationMember) {
  return new Date(
    member.membershipWindows?.at(-1)?.after ?? member.createdAt
  ).getTime();
}

function latestDate<T extends Date | null | undefined>(
  current: T,
  next: number | null
): T | Date {
  return next === null || (current && new Date(current).getTime() >= next)
    ? current
    : new Date(next);
}

// The server owns membership, preferences and keys. Carry forward only newer
// peer positions from the same membership, never a departed reader's history.
function advanceDetail(
  detail: ConversationDetailResponse,
  viewerId: string,
  marks: ReceiptRoster
): ConversationDetailResponse {
  const { conversation } = detail;
  const members = conversation.members.map((member) => {
    const prior = marks.get(member.userId);
    if (!prior || member.leftAt || member.userId === viewerId) {
      return member;
    }
    const lastDeliveredAt = latestDate(
      member.lastDeliveredAt,
      prior.deliveredAt
    );
    const lastReadAt = latestDate(member.lastReadAt, prior.readAt);
    return lastDeliveredAt === member.lastDeliveredAt &&
      lastReadAt === member.lastReadAt
      ? member
      : { ...member, lastDeliveredAt, lastReadAt };
  });
  return { ...detail, conversation: { ...conversation, members } };
}

export function createConversationReceipts(
  client: QueryClient,
  conversationId: string,
  viewerId?: string
) {
  const queryKey = conversationDetailKey(conversationId, viewerId);
  // The stream may beat the first detail request. Keep only the two newest
  // positions per sender until the first roster can validate them.
  let pending: ReceiptRoster = new Map();
  function receive(
    id: string,
    sender: string,
    timestamp: string,
    read: boolean
  ) {
    if (!viewerId || id !== conversationId || !sender || sender === viewerId) {
      return;
    }
    const detail = client.getQueryData<ConversationDetailResponse>(queryKey);
    if (!detail) {
      const before = pending.has(sender)
        ? pending
        : new Map(pending).set(sender, EMPTY_WATERMARKS);
      pending = applyReceipt(before, sender, timestamp, read);
      return;
    }
    if (
      detail.conversation.id !== conversationId ||
      !activeViewer(detail, viewerId)
    ) {
      return;
    }
    const current = mergeReceiptRoster(detail.conversation.members, viewerId);
    const next = applyReceipt(current, sender, timestamp, read);
    if (next !== current) {
      client.setQueryData(queryKey, advanceDetail(detail, viewerId, next));
    }
  }

  // Merge at cache commit time, including detail reads already in flight when
  // an acknowledgement arrived. Reopening a thread immediately sees that result.
  function structuralSharing(oldData: unknown, newData: unknown) {
    const previous = oldData as ConversationDetailResponse | undefined;
    const incoming = newData as ConversationDetailResponse;
    const buffered = pending;
    pending = new Map();
    const viewer = viewerId && activeViewer(incoming, viewerId);
    if (!viewerId || !viewer || incoming.conversation.id !== conversationId) {
      return incoming;
    }
    let detail = buffered.size
      ? advanceDetail(incoming, viewerId, buffered)
      : incoming;
    const priorViewer = previous && activeViewer(previous, viewerId);
    if (
      previous?.conversation.id === conversationId &&
      priorViewer &&
      joinedAt(priorViewer) === joinedAt(viewer)
    ) {
      const active = new Map(
        detail.conversation.members.map((member) => [member.userId, member])
      );
      const retained = previous.conversation.members.filter((member) => {
        const current = active.get(member.userId);
        return (
          current && !current.leftAt && joinedAt(current) === joinedAt(member)
        );
      });
      detail = advanceDetail(
        detail,
        viewerId,
        mergeReceiptRoster(retained, viewerId)
      );
    }
    return replaceEqualDeep(previous, detail);
  }
  return {
    options: { queryKey, refetchOnMount: "always" as const, structuralSharing },
    receive,
  };
}
