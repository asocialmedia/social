import { denPreviewItems, excerpt } from "@asm/notifications/shared";
import type { NotificationRecord } from "@asm/notifications/shared";
import {
  createContext,
  use,
  useMemo,
  useEffect,
  useSyncExternalStore,
} from "react";
import type { ReactNode } from "react";

import { useSessionContext } from "@/features/auth/state/session";
import { previewBatchForItems } from "@/features/messages/lib/conversation-preview-requests";
import { messageDecryptor } from "@/features/messages/lib/decryptor";
import { messagePreviewText } from "@/features/messages/lib/message-preview";
import {
  MessagesIdentityProvider,
  useMessagesIdentity,
} from "@/features/messages/state/message-identity";
import { useConversationList } from "@/features/messages/state/use-messages-data";

const MessageIds = createContext(new Map<string, string>());

interface Props {
  children: ReactNode;
  rows: readonly NotificationRecord[];
}

function ResolvedPreviews({ children, rows }: Props) {
  const { user } = useSessionContext();
  const { getBaseKeys, status } = useMessagesIdentity();
  const list = useConversationList();
  const matches = useMemo(
    () =>
      status === "ready" && user && !list.error && !list.loading
        ? denPreviewItems(
            rows,
            list.rows.filter((item) => item.mineUserId === user.id),
            user.id
          )
        : [],
    [list.rows, list.error, list.loading, rows, status, user]
  );
  const requests = useMemo(() => previewBatchForItems(matches), [matches]);
  useEffect(() => {
    if (requests.length) {
      messageDecryptor.request(requests, { getBaseKeys });
    }
  }, [requests, getBaseKeys]);
  const ids = useMemo(
    () =>
      new Map(requests.map((item) => [item.conversationId, item.message.id])),
    [requests]
  );
  return <MessageIds value={ids}>{children}</MessageIds>;
}

export function DenPreviews({ children, rows }: Props) {
  if (!rows.some((row) => row.type === "DEN_MESSAGE")) {
    return children;
  }
  return (
    <MessagesIdentityProvider>
      <ResolvedPreviews rows={rows}>{children}</ResolvedPreviews>
    </MessagesIdentityProvider>
  );
}

export function useDenPreview(row: NotificationRecord) {
  const ids = use(MessageIds);
  const id =
    row.type === "DEN_MESSAGE"
      ? ids.get(row.conversationId ?? row.conversation?.id ?? "")
      : undefined;
  const payload = useSyncExternalStore(messageDecryptor.subscribe, () =>
    id ? messageDecryptor.get(id) : undefined
  );
  return typeof payload === "object" && payload
    ? excerpt(messagePreviewText(payload))
    : undefined;
}
