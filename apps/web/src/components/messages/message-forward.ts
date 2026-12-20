import type { MessagePayload } from "@/lib/messages/crypto";
import type { DecryptEntry } from "@/lib/messages/decryptor";
import type { MessageData } from "@/lib/messages/types";

// Mirrors mobile's forwarding gate: only live decrypted text and post-card
// payloads can be forwarded; media stays put rather than re-uploading bytes
// stored under another conversation's link.
export function canForwardMessagePayload(
  entry: DecryptEntry | null | undefined,
  deleted: boolean
): boolean {
  return buildForwardPayload(entry, "", deleted) !== null;
}

// Builds a fresh payload for the target conversation, intentionally dropping
// source reply linkage so replyToId/replyToSenderId never leak across threads.
export function buildForwardPayload(
  entry: DecryptEntry | null | undefined,
  caption: string,
  deleted = false
): MessagePayload | null {
  if (deleted || !entry || entry === "error" || entry === "pending") {
    return null;
  }
  const trimmed = caption.trim();
  if (entry.type === "post") {
    if (!entry.postId?.trim()) {
      return null;
    }
    return {
      content: trimmed || entry.content,
      postId: entry.postId,
      type: "post",
    };
  }
  if (entry.type === "text") {
    const content = trimmed || entry.content;
    if (!content.trim()) {
      return null;
    }
    return {
      content,
      type: "text",
    };
  }
  return null;
}

export interface ForwardSendDependencies<TConversation extends { id: string }> {
  createConversation: (recipientId: string) => Promise<{
    conversation: TConversation;
  }>;
  ensureConversationKeys: (
    conversation: TConversation,
    privateKey: CryptoKey,
    senderId: string
  ) => Promise<Uint8Array | null>;
  fetchConversationDetail: (conversationId: string) => Promise<{
    mySentCount: number;
  }>;
  isIndexConflict: (error: unknown) => number | null;
  sendEncryptedMessage: (
    conversationId: string,
    rootKey: Uint8Array,
    senderId: string,
    ratchetIndex: number,
    payload: MessagePayload
  ) => Promise<MessageData>;
}

// Module-scoped send pipeline so React Compiler components never lower throw
// statements directly. Retries once when the server reports a ratchet index
// mismatch (409) from a concurrent send.
export async function sendPayloadWithRetry<
  TConversation extends { id: string },
>(
  payload: MessagePayload,
  privateKey: CryptoKey,
  recipientId: string,
  senderId: string,
  deps: ForwardSendDependencies<TConversation>
): Promise<{ conversationId: string; sent: MessageData }> {
  const { conversation } = await deps.createConversation(recipientId);
  const rootKey = await deps.ensureConversationKeys(
    conversation,
    privateKey,
    senderId
  );
  if (!rootKey) {
    throw new Error("Couldn't prepare conversation keys");
  }
  const { mySentCount } = await deps.fetchConversationDetail(conversation.id);
  try {
    const sent = await deps.sendEncryptedMessage(
      conversation.id,
      rootKey,
      senderId,
      mySentCount,
      payload
    );
    return { conversationId: conversation.id, sent };
  } catch (error) {
    const expectedIndex = deps.isIndexConflict(error);
    if (expectedIndex !== null) {
      const sent = await deps.sendEncryptedMessage(
        conversation.id,
        rootKey,
        senderId,
        expectedIndex,
        payload
      );
      return { conversationId: conversation.id, sent };
    }
    throw error;
  }
}
