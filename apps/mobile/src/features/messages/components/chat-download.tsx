import type {
  MediaImageAttachment,
  MediaVideoAttachment,
} from "@asm/messages/payload";
import { isHdMedia, originalChatMedia } from "@asm/messages/payload";
import { randomUUID } from "expo-crypto";
import { Directory, File, Paths } from "expo-file-system";
import * as MediaLibrary from "expo-media-library";
import { Check, Download } from "lucide-react-native";
import { useRef, useState } from "react";
import { Platform, Pressable, Text } from "react-native";

import { toast } from "@/components/feedback/toast";
import { authClient } from "@/features/auth/lib/auth-client";
import { getApiBaseUrl } from "@/lib/network/api-env";
import { withAuthHeaders } from "@/lib/network/auth-headers";

async function saveOriginal(path: string) {
  if (Platform.OS !== "android" || Number(Platform.Version) < 29) {
    const permission = await MediaLibrary.requestPermissionsAsync(true);
    if (!permission.granted) {
      throw new Error("Allow access to save media in your device settings.");
    }
  }
  const cookie = await authClient.getCookie();
  if (!cookie) {
    throw new Error("Sign in again to save this attachment.");
  }
  const staging = new Directory(Paths.cache, "chat-downloads", randomUUID());
  staging.create({ intermediates: true });
  try {
    const file = await File.downloadFileAsync(getApiBaseUrl() + path, staging, {
      headers: withAuthHeaders({}, cookie),
    });
    await MediaLibrary.Asset.create(file.uri);
  } finally {
    if (staging.exists) {
      staging.delete();
    }
  }
}

export function ChatDownload({
  attachment,
  ephemeral,
}: {
  attachment: MediaImageAttachment | MediaVideoAttachment;
  ephemeral: boolean;
}) {
  const path = originalChatMedia(attachment.url, ephemeral);
  const [status, setStatus] = useState<"ready" | "busy" | "saved">("ready");
  const pending = useRef(false);
  if (!path) {
    return null;
  }
  const save = async () => {
    if (pending.current) {
      return;
    }
    pending.current = true;
    setStatus("busy");
    try {
      await saveOriginal(path);
      setStatus("saved");
      toast({ title: "Saved to gallery" });
    } catch {
      setStatus("ready");
      toast({
        title: "Couldn't save attachment",
        description:
          "Check your connection and gallery permissions, then try again.",
        variant: "destructive",
      });
    }
    pending.current = false;
  };
  const Icon = status === "saved" ? Check : Download;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={
        status === "saved" ? "Saved to gallery" : "Save original to gallery"
      }
      accessibilityState={{
        busy: status === "busy",
        disabled: status !== "ready",
      }}
      disabled={status !== "ready"}
      onPress={save}
      hitSlop={5}
      className="absolute bottom-2 left-2 min-h-8 min-w-8 flex-row items-center justify-center gap-1 rounded-full border border-white/30 bg-black/60 px-2 active:opacity-70"
    >
      <Icon size={16} color="white" />
      {status === "busy" ? (
        <Text className="font-sofiaProSoftMed text-xs text-white">Saving…</Text>
      ) : null}
      {status !== "busy" && isHdMedia(attachment) ? (
        <Text className="font-sofiaProSoftMed text-xs text-white">HD</Text>
      ) : null}
    </Pressable>
  );
}
