import { useEffect } from "react";
import { AppState } from "react-native";

import { toast } from "@/components/feedback/toast";
import { authClient } from "@/features/auth/lib/auth-client";
import { useSessionContext } from "@/features/auth/state/session";
import { submitVote, submitBookmark } from "@/features/feed/lib/feed-api";

import { getApiBaseUrl } from "../network/api-env";
import { useConnectivity } from "../network/connectivity";
import type { Pending } from "./outbox";
import {
  publishPending,
  readPending,
  removePending,
  usePending,
} from "./queue";

async function deliver(user: string, item: Pending, active: () => boolean) {
  const session = await authClient.getSession();
  if (session.data?.user?.id !== user) {
    return false;
  }
  const cookie = await authClient.getCookie();
  if (!cookie || !active()) {
    return false;
  }
  const options = { apiBase: getApiBaseUrl(), cookie };
  if (item.kind === "bookmark") {
    await submitBookmark(item.postId, item.save, options);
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
    const detail = await fetchConversationDetail(item.conversationId, options);
    if (!active()) {
      return false;
    }
    const root = await ensureConversationKeys(
      detail.conversation,
      identity.privateKey,
      user,
      {
        postKeys: (target, keys) => postConversationKeys(target, keys, options),
        refreshConversation: async () => {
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
      const { transcriptStore } =
        await import("@/features/messages/state/transcript-store");
      if (active()) {
        transcriptStore.appendMessage(item.conversationId, sent);
      }
    }
  }
  return true;
}
let running = false;
export function OfflineSync() {
  const { user } = useSessionContext();
  const owner = user?.id;
  const offline = useConnectivity((s) => s.offline);
  useEffect(() => {
    if (!owner) {
      return;
    }
    let live = true;
    const active = () => live && !useConnectivity.getState().offline;
    async function sync() {
      if (!owner || running || !live) {
        return;
      }
      running = true;
      try {
        const items = readPending(owner);
        publishPending(owner, items);
        for (const item of items) {
          if (
            !active() ||
            !readPending(owner).some((entry) => entry.id === item.id)
          ) {
            break;
          }
          try {
            if (Date.now() - item.created > 86_400_000) {
              toast({
                title: "An offline change expired before it could sync",
              });
            } else {
              // oxlint-disable-next-line no-await-in-loop -- preserve send order and ratchet indices
              const delivered = await deliver(
                owner,
                item,
                () =>
                  active() &&
                  readPending(owner).some((entry) => entry.id === item.id)
              );
              if (!delivered) {
                break;
              }
            }
          } catch (error) {
            const status = Number(
              error && typeof error === "object" && "status" in error
                ? error.status
                : 0
            );
            if (![400, 403, 404, 410, 422].includes(status)) {
              break;
            }
            toast({
              title: "An offline change was rejected",
              description: "Check access before trying again.",
            });
          }
          if (live) {
            removePending(owner, item.id);
          }
        }
      } catch {
        // Retry after the device unlocks or secure storage becomes available.
      }
      running = false;
    }
    void sync();
    if (offline) {
      return () => {
        live = false;
      };
    }
    const interval = setInterval(() => {
      if (AppState.currentState === "active" && usePending.getState().count) {
        void sync();
      }
    }, 30_000);
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        void sync();
      }
    });
    return () => {
      live = false;
      clearInterval(interval);
      sub.remove();
    };
  }, [offline, owner]);
  return null;
}
