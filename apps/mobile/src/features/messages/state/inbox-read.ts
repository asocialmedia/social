import { changedMessageIds } from "../lib/changed-message-ids";
import { fetchConversationList } from "../lib/client";
import type { ConversationListResponse } from "../lib/client";
import { messageDecryptor } from "../lib/decryptor";
import { conversationListStore } from "./conversation-list-store";

type Options = Parameters<typeof fetchConversationList>[0];

let pending:
  | {
      userId: string;
      options: Options;
      read: Promise<ConversationListResponse>;
      published?: boolean;
      revision: number;
    }
  | undefined;

let revision = 0;

export function invalidateInboxRead() {
  revision += 1;
  pending = undefined;
}

// The badge and the inbox often wake together. Only share the first page,
// and never let an older request write across a session or stream event.
export async function readInbox(
  userId: string,
  options: Options,
  active: () => boolean
) {
  if (
    !pending ||
    pending.userId !== userId ||
    pending.options.apiBase !== options.apiBase ||
    pending.options.cookie !== options.cookie
  ) {
    revision += 1;
    pending = {
      revision,
      userId,
      options,
      read: fetchConversationList({ ...options, fresh: true }),
    };
  }
  const request = pending;
  try {
    const response = await request.read;
    if (request.revision !== revision || !active()) {
      return;
    }
    if (request.published) {
      return response;
    }
    request.published = true;
    const previous = conversationListStore
      .getSnapshot()
      .rows.flatMap((row) => (row.lastMessage ? [row.lastMessage] : []));
    const incoming = response.items.flatMap((row) =>
      row.lastMessage ? [row.lastMessage] : []
    );
    for (const id of changedMessageIds(previous, incoming)) {
      messageDecryptor.invalidate(id);
    }
    conversationListStore.replaceAll(response, userId, Date.now(), true);
    return response;
  } finally {
    if (pending === request) {
      pending = undefined;
    }
  }
}
