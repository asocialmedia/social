// Clear only session memory on sign-out; SecureStore and server history survive.
import { replayCursorStorage } from "../lib/change-replay-plan";
import { discardMessageMedia } from "../lib/client";
import { messageDecryptor } from "../lib/decryptor";
import { forgetCachedPrivateKey } from "../lib/secure-key-store";
import { senderRatchet } from "../lib/sender-ratchet";
import { conversationListStore } from "./conversation-list-store";
import { invalidateInboxRead } from "./inbox-read";
import { clearMessageCacheSession } from "./message-cache";
import {
  messageSubmissions,
  releaseFailedUploads,
  submissionScope,
} from "./message-submissions";
import { useMessageTextDraft } from "./message-text-draft";
import { useSharedPostDraft } from "./shared-post-draft";
import { transcriptStore } from "./transcript-store";
import { unreadMessageStore } from "./unread-message-store";

export async function releaseFailedMessageUploads(
  apiBase: string,
  viewerId: string | undefined,
  getCookie: () => Promise<string | null | undefined>,
  signal: AbortSignal
) {
  if (!viewerId || !messageSubmissions.getState().entries.size) {
    return;
  }
  const cookie = await getCookie();
  if (!cookie || signal.aborted) {
    return;
  }
  await releaseFailedUploads(
    messageSubmissions,
    submissionScope(apiBase, viewerId),
    (id) => discardMessageMedia(id, { apiBase, cookie }, signal)
  );
}

export function clearMessageSession(): void {
  messageSubmissions.setState({ entries: new Map() });
  useMessageTextDraft.setState({ drafts: {} });
  useSharedPostDraft.setState({ drafts: {} });
  invalidateInboxRead();
  clearMessageCacheSession();
  messageDecryptor.configureScope("signed-out");
  forgetCachedPrivateKey();
  senderRatchet.forget();
  replayCursorStorage.clear();
  conversationListStore.reset();
  unreadMessageStore.configure(null);
  transcriptStore.clearAll();
}
