import { authClient } from "@/features/auth/lib/auth-client";
import { bookmarkChanged } from "@/features/bookmarks/lib/bookmark-changes";
import { submitBookmark, submitVote } from "@/features/feed/lib/feed-api";

import { getApiBaseUrl } from "../network/api-env";
import type { Pending } from "./outbox";
import { replayPending } from "./outbox";
import { readPending, publishPending, removePending } from "./queue";

async function deliver(user: string, item: Pending, active: () => boolean) {
  const cookie = await authClient.getCookie();
  const session = await authClient.getSession();
  if (session.data?.user?.id !== user) {
    return false;
  }
  if (!cookie || cookie !== (await authClient.getCookie()) || !active()) {
    return false;
  }
  const options = { apiBase: getApiBaseUrl(), cookie };
  if (item.kind === "bookmark") {
    await submitBookmark(item.postId, item.save, options);
    if (active()) {
      bookmarkChanged(user, item.postId, item.save);
    }
  } else if (item.kind === "vote") {
    await submitVote(
      item.postId,
      item.value,
      item.value === 0,
      options,
      item.commentId
    );
  } else {
    const { configureNativeMessageCrypto } =
      await import("@/features/messages/state/native-message-crypto");
    const { bootstrapMessageIdentity } =
      await import("@/features/messages/lib/identity-bootstrap");
    const {
      fetchConversationDetail,
      ensureConversationKeys,
      sendEncryptedMessage,
      postConversationKeys,
    } = await import("@/features/messages/lib/client");
    await configureNativeMessageCrypto();
    if (!active()) {
      return false;
    }
    const identity = await bootstrapMessageIdentity(user, options);
    if (
      !identity.privateKey ||
      identity.identity?.publicKey !== item.publicKey ||
      !active()
    ) {
      return false;
    }
    const detail = await fetchConversationDetail(
      item.conversationId,
      options,
      true
    );
    if (!active()) {
      return false;
    }
    const root = await ensureConversationKeys(
      detail.conversation,
      identity.privateKey,
      user,
      {
        postKeys: (target, keys) => postConversationKeys(target, keys, options),
        refreshAfterConflict: async () => {
          const detailResponse = await fetchConversationDetail(
            item.conversationId,
            options
          );
          return detailResponse.conversation;
        },
      }
    );
    if (!root || !active()) {
      return false;
    }
    const { transcriptStore } =
      await import("@/features/messages/state/transcript-store");
    if (!active()) {
      return false;
    }
    const acknowledge = transcriptStore.captureDelivery();
    const sent = await sendEncryptedMessage(
      item.conversationId,
      root,
      user,
      detail.mySentCount,
      { type: "text", content: item.content },
      options,
      item.id
    );
    if (active()) {
      acknowledge(item.conversationId, sent);
    }
  }
  return true;
}
let running = false;

export async function syncPending(
  owner: string,
  live: () => boolean,
  notify?: (reason: "expired" | "rejected") => void
) {
  if (running || !live()) {
    return;
  }
  running = true;
  try {
    const items = readPending(owner);
    publishPending(owner, items);
    // Limit work in a scheduled wake. A foreground pass can drain the rest.
    await replayPending(notify ? items : items.slice(0, 3), {
      active: (id) =>
        live() && readPending(owner).some((entry) => entry.id === id),
      deliver: (item, active) => deliver(owner, item, active),
      finish: (item, result) => {
        if (result !== "sent") {
          if (!notify) {
            return;
          }
          notify(result);
        }
        removePending(owner, item.id);
      },
    });
  } finally {
    running = false;
  }
}
