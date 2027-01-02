import { requireOptionalNativeModule } from "expo";
import type { ImageRef } from "expo-image";
import type { NotificationTaskPayload } from "expo-notifications";
import * as TaskManager from "expo-task-manager";
import { AppState, Platform } from "react-native";

import { authClient } from "@/features/auth/lib/auth-client";
import { resolveAvatarWithFallback } from "@/features/home/components/profile-utils";
import { boundedChatRead } from "@/features/messages/lib/lifecycle-recovery";
import { installFetchInterceptor } from "@/lib/installation/install-fetch";
import { getApiBaseUrl } from "@/lib/network/api-env";

import { previewCandidate } from "./message-preview";
import { isVisibleChatPush } from "./visible-chat";

const task = "asm.message.preview.v1";
const renderer = requireOptionalNativeModule<{
  show: (
    id: string,
    channel: string,
    title: string,
    body: string,
    avatar: ImageRef | null,
    update: boolean
  ) => Promise<void>;
  clear: () => Promise<void>;
}>("MessageNotifications");
let activePath = "";
let generation = 0;
export function trackNotificationPath(path: string) {
  activePath = path;
}
export async function clearMessageNotices() {
  generation += 1;
  await renderer?.clear().catch(() => {
    // Sign-out must still complete if the OS already removed the notices.
  });
}

export async function registerMessageTask() {
  if (!renderer || Platform.OS !== "android") {
    return false;
  }
  try {
    if (!(await TaskManager.isTaskRegisteredAsync(task))) {
      const { registerTaskAsync } = await import("expo-notifications");
      await registerTaskAsync(task);
    }
    return true;
  } catch {
    return false;
  }
}

async function resolvePreview(id: string, cookie: string) {
  const apiBase = getApiBaseUrl();
  installFetchInterceptor(apiBase);
  const { fetchConversationList, toWrappedKeyPayloads } =
    await import("@/features/messages/lib/client");
  const options = { apiBase, cookie, timeoutMs: 4500, fresh: true };
  const [list, session] = await Promise.all([
    fetchConversationList(options),
    authClient.getSession(),
  ]);
  const userId = session.data?.user.id;
  if (!userId) {
    throw new Error("Session unavailable");
  }
  const candidate = previewCandidate(list.items, id, userId);
  if (!candidate) {
    return null;
  }
  const { conversation, message, sender } = candidate;
  const { secureMessageKeyStore } =
    await import("@/features/messages/lib/secure-key-store");
  const stored = await secureMessageKeyStore.getPrivateKey(userId);
  if (!stored) {
    throw new Error("Messages locked");
  }
  const { createConversationKeySource } =
    await import("@/features/messages/lib/conversation-key-source");
  const { decryptMessageWithBaseKey, importPrivateKeyJwk } =
    await import("@/features/messages/lib/crypto");
  const { messagePreviewText } =
    await import("@/features/messages/lib/message-preview");
  const source = createConversationKeySource(
    importPrivateKeyJwk(stored),
    userId,
    () => Promise.resolve(options)
  );
  const keys = await source.getBaseKeys(conversation.id, {
    conversation,
    keys: toWrappedKeyPayloads(conversation.keys),
  });
  for (const key of keys) {
    try {
      const payload = decryptMessageWithBaseKey(
        key,
        message.senderId,
        conversation.id,
        message
      );
      const body = messagePreviewText(payload).slice(0, 512);
      return {
        body,
        title: sender.displayName || sender.username,
        avatar: resolveAvatarWithFallback(
          sender.avatarUrl,
          apiBase,
          message.senderId
        ),
      };
    } catch {
      // An earlier key epoch may own this message.
    }
  }
  throw new Error("Message unavailable");
}

async function loadAvatar(uri: string) {
  if (!uri.startsWith("https://")) {
    return null;
  }
  const { Image } = await import("expo-image");
  return Image.loadAsync(uri, { maxWidth: 160, maxHeight: 160 });
}

if (renderer && Platform.OS === "android") {
  TaskManager.defineTask<NotificationTaskPayload>(
    task,
    async ({ data, error }) => {
      if (error || !data || !("data" in data)) {
        return;
      }
      const notice = data.data;
      const { localMessage, notificationId: id, channelId: channel } = notice;
      const version = generation;
      const hidden = () =>
        version !== generation ||
        isVisibleChatPush(
          notice,
          activePath,
          AppState.currentState === "active"
        );
      if (
        localMessage !== "1" ||
        typeof id !== "string" ||
        typeof channel !== "string" ||
        hidden()
      ) {
        return;
      }
      const cookie = await authClient.getCookie();
      if (!cookie) {
        return;
      }
      const preview = await boundedChatRead(
        () => resolvePreview(id, cookie),
        undefined,
        5000
      ).catch(() => ({
        title: "Asocialmedia",
        body: "You have a new message",
        avatar: "",
      }));
      if (
        preview === null ||
        cookie !== (await authClient.getCookie()) ||
        hidden()
      ) {
        return;
      }
      const { title, body } = preview;
      await renderer.show(id, channel, title, body, null, false);
      if (!preview.avatar) {
        return;
      }
      const avatar = await boundedChatRead(
        () => loadAvatar(preview.avatar),
        undefined,
        2000
      ).catch(() => null);
      if (avatar && cookie === (await authClient.getCookie()) && !hidden()) {
        await renderer.show(id, channel, title, body, avatar, true);
      }
    }
  );
}
