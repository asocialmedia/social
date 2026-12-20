import { ChannelShare } from "@asm/messages";
import { randomUUID } from "expo-crypto";
import { useEffect, useReducer, useState } from "react";
import { Pressable, Text, View } from "react-native";
import Animated, { FadeInDown, ReduceMotion } from "react-native-reanimated";

import { UserAvatar } from "@/components/avatar/user-avatar";
import { toast } from "@/components/feedback/toast";
import { authClient } from "@/features/auth/lib/auth-client";
import {
  fetchCommunityChatChannels,
  sendCommunityChatMessage,
} from "@/features/communities/lib/community-chat-api";
import { communityChatUiEnabled } from "@/features/communities/lib/community-chat-features";
import {
  SettingsButton,
  SettingsCard,
  SettingsInput,
} from "@/features/settings/components/settings-ui";
import { getApiBaseUrl } from "@/lib/network/api-env";
import { useAppTheme } from "@/theme";

import { fetchCommunityChatInbox } from "../lib/client";
import { MessagesIdentityProvider } from "../state/message-identity";
import { MessageSharePicker } from "./message-share-picker";

async function options() {
  return { apiBase: getApiBaseUrl(), cookie: await authClient.getCookie() };
}
export function ShareDestinations({
  postId,
  url,
  close,
}: {
  postId?: string;
  url: string;
  close: () => void;
}) {
  const [groups, setGroups] = useState(false);
  return (
    <View className="gap-3">
      {communityChatUiEnabled ? (
        <View className="flex-row gap-2">
          <View className="flex-1">
            <SettingsButton
              tone={groups ? "gray" : "primary"}
              label="People"
              onPress={() => setGroups(false)}
            />
          </View>
          <View className="flex-1">
            <SettingsButton
              tone={groups ? "primary" : "gray"}
              label="Communities"
              onPress={() => setGroups(true)}
            />
          </View>
        </View>
      ) : null}
      <Animated.View
        key={groups ? "channels" : "people"}
        entering={FadeInDown.duration(160).reduceMotion(ReduceMotion.System)}
      >
        {groups ? (
          <Channels url={url} close={close} />
        ) : (
          <MessagesIdentityProvider>
            <MessageSharePicker postId={postId} url={url} onSent={close} />
          </MessagesIdentityProvider>
        )}
      </Animated.View>
    </View>
  );
}

function Channels({ url, close }: { url: string; close: () => void }) {
  const { theme } = useAppTheme();
  const [caption, setCaption] = useState("");
  const [view, setView] = useState<ReturnType<ChannelShare["snapshot"]>>();
  const [flow] = useReducer(
    (value: ChannelShare) => value,
    undefined,
    () =>
      new ChannelShare({
        inbox: async () => fetchCommunityChatInbox(await options()),
        channels: async (slug) =>
          fetchCommunityChatChannels(slug, await options()),
        send: async (slug, id, input) =>
          sendCommunityChatMessage(slug, id, input, await options()),
        update: setView,
        uuid: randomUUID,
        done: () => {
          toast({ title: "Shared in channel" });
          close();
        },
      })
  );
  useEffect(() => {
    void flow.load();
  }, [flow]);
  if (!view) {
    return null;
  }
  const color = { color: theme.inputText };
  return (
    <View className="gap-3">
      <Text style={color} accessibilityRole="header" className="font-semibold">
        {view.title}
      </Text>
      {view.busy ? (
        <Text accessibilityLiveRegion="polite" style={color}>
          Working…
        </Text>
      ) : null}
      {view.error ? (
        <Text
          accessibilityRole="alert"
          style={{ color: theme.errorBannerText }}
        >
          {view.error}
        </Text>
      ) : null}
      {view.confirm ? (
        <SettingsCard>
          <Text style={color}>
            Everyone with channel access can see this link and your caption.
          </Text>
          <Text style={{ color: theme.dividerText }} numberOfLines={2}>
            {url}
          </Text>
          <SettingsInput
            label="Optional caption"
            maxLength={500}
            value={caption}
            onChangeText={setCaption}
            editable={!view.busy}
          />
          <SettingsButton
            label="Send to channel"
            disabled={view.busy}
            onPress={() => {
              void flow.send(url, caption);
            }}
          />
        </SettingsCard>
      ) : null}
      {view.rows.map((row) => (
        <Pressable
          key={row.id}
          accessibilityRole="button"
          disabled={view.busy}
          onPress={() => {
            void flow.choose(row.id);
          }}
          style={({ pressed }) => ({
            transform: [{ scale: pressed ? 0.98 : 1 }],
          })}
        >
          <SettingsCard>
            <View className="flex-row items-center gap-3">
              <UserAvatar size={38} url={row.avatarUrl} seed={row.id} />
              <View className="flex-1">
                <Text style={color} className="font-semibold">
                  {row.title}
                </Text>
                <Text style={{ color: theme.dividerText }}>{row.subtitle}</Text>
              </View>
            </View>
          </SettingsCard>
        </Pressable>
      ))}
      {!view.busy && !view.confirm && !view.rows.length && !view.error ? (
        <Text style={color}>
          {view.back
            ? "No writable channels here."
            : "Join a community to share in its channels."}
        </Text>
      ) : null}
      {view.error && !view.rows.length && !view.back ? (
        <SettingsButton
          label="Retry"
          onPress={() => {
            void flow.load();
          }}
        />
      ) : null}
      {view.back ? (
        <SettingsButton
          disabled={view.busy}
          tone="gray"
          label="Back"
          onPress={() => flow.back()}
        />
      ) : null}
    </View>
  );
}
