"use client";

import { denPreviewItems, excerpt } from "@asm/notifications/shared";
import type { NotificationRecord } from "@asm/notifications/shared";
import { useQuery } from "@tanstack/react-query";
import { createContext, use, useMemo } from "react";
import type { ReactNode } from "react";

import {
  MessageIdentityProvider,
  useMessagesIdentity,
} from "@/components/messages/message-identity-provider";
import { useConversationPreviewRequests } from "@/components/messages/use-conversation-preview-requests";
import { useSession } from "@/lib/auth/session-context";
import { conversationListQuery } from "@/lib/messages/conversation-list-query";
import { messagePreviewText } from "@/lib/messages/message-preview";
import { useDecryptEntry } from "@/lib/messages/use-decrypt-entry";

const MessageIds = createContext(new Map<string, string>());

interface Props {
  children: ReactNode;
  rows: readonly NotificationRecord[];
}

function ResolvedPreviews({ children, rows }: Props) {
  const { user } = useSession();
  const { status } = useMessagesIdentity();
  const { data, isFetchedAfterMount, isError } = useQuery({
    ...conversationListQuery(user?.id),
    refetchOnMount: "always",
    refetchInterval: 30_000,
  });
  const matches = useMemo(
    () =>
      status === "ready" && user && data && isFetchedAfterMount && !isError
        ? denPreviewItems(rows, data.items, user.id)
        : [],
    [data, rows, status, user, isFetchedAfterMount, isError]
  );
  useConversationPreviewRequests(matches);
  const ids = useMemo(
    () =>
      new Map(
        matches.map((item) => [
          item.conversation.id,
          item.lastMessage?.id ?? "",
        ])
      ),
    [matches]
  );
  return <MessageIds value={ids}>{children}</MessageIds>;
}

export function DenPreviews({ children, rows }: Props) {
  if (!rows.some((row) => row.type === "DEN_MESSAGE")) {
    return children;
  }
  return (
    <MessageIdentityProvider>
      <ResolvedPreviews rows={rows}>{children}</ResolvedPreviews>
    </MessageIdentityProvider>
  );
}

export function useDenPreview(row: NotificationRecord) {
  const ids = use(MessageIds);
  const payload = useDecryptEntry(
    row.type === "DEN_MESSAGE"
      ? ids.get(row.conversationId ?? row.conversation?.id ?? "")
      : undefined
  );
  return typeof payload === "object" && payload
    ? excerpt(messagePreviewText(payload))
    : undefined;
}
