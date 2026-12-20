import { ChannelShare, shareExcerpt } from "@asm/messages";
import type { ShareAuthor } from "@asm/messages";
import { randomUUID } from "expo-crypto";
import { Image } from "expo-image";
import {
  ArrowLeft,
  Eye,
  Hash,
  Send,
  Users,
  MessagesSquare,
} from "lucide-react-native";
import { useEffect, useReducer, useState } from "react";
import { Pressable, Text, View } from "react-native";
import Animated, { FadeInDown, ReduceMotion } from "react-native-reanimated";

import { UserAvatar } from "@/components/avatar/user-avatar";
import { toast } from "@/components/feedback/toast";
import { Gradient3D } from "@/components/surface/gradient-3d";
import { authClient } from "@/features/auth/lib/auth-client";
import {
  fetchCommunityChatChannels,
  sendCommunityChatMessage,
} from "@/features/communities/lib/community-chat-api";
import { communityChatUiEnabled } from "@/features/communities/lib/community-chat-features";
import { BlueskyIcon } from "@/features/feed/components/bluesky-icon";
import { chipRaised } from "@/features/search/components/spotlight-recipes";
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
import { ShareTile } from "./share-tile";

async function options() {
  return { apiBase: getApiBaseUrl(), cookie: await authClient.getCookie() };
}
export function ShareDestinations({
  postId,
  author,
  preview,
  thumbnail,
  url,
  close,
  attempts,
  pending,
  setPending,
}: {
  attempts: Map<string, string>;
  pending: boolean;
  setPending: (pending: boolean) => void;
  postId?: string;
  author?: ShareAuthor;
  preview: string;
  thumbnail?: string | null;
  url: string;
  close: () => void;
}) {
  const { theme, isDark } = useAppTheme();
  const tile = chipRaised(isDark);
  const card = (
    <View className="gap-2 px-1 py-1">
      {author ? (
        <View className="flex-row items-center gap-2">
          <UserAvatar size={36} url={author.avatarUrl} seed={author.handle} />
          <View className="flex-1">
            <Text
              numberOfLines={1}
              className="text-sm font-semibold"
              style={{ color: theme.inputText }}
            >
              {author.name}
            </Text>
            {author.handle ? (
              <Text
                numberOfLines={1}
                className="text-xs"
                style={{ color: theme.dividerText }}
              >
                @{author.handle}
              </Text>
            ) : null}
          </View>
          {author.network === "Bluesky" ? (
            <BlueskyIcon size={21} />
          ) : (
            <Gradient3D
              radius={10}
              colors={tile.colors}
              shadows={tile.shadows}
              style={{ paddingHorizontal: 9, paddingVertical: 4 }}
            >
              <Text
                className="text-xs font-semibold"
                style={{ color: theme.inputText }}
              >
                {author.network}
              </Text>
            </Gradient3D>
          )}
        </View>
      ) : null}
      <View className="flex-row items-center gap-3">
        <Text
          numberOfLines={3}
          className="flex-1 text-sm leading-5"
          style={{ color: theme.inputText }}
        >
          {shareExcerpt(preview)}
        </Text>
        {thumbnail ? (
          <Image
            source={{ uri: thumbnail }}
            style={{ width: 68, height: 68, borderRadius: 12 }}
            contentFit="cover"
          />
        ) : null}
      </View>
    </View>
  );
  const [groups, setGroups] = useState(false);
  return (
    <View className="gap-3">
      {communityChatUiEnabled ? (
        <View className="flex-row gap-2">
          <View className="flex-1">
            <SettingsButton
              tone={groups ? "gray" : "primary"}
              leadingIcon={MessagesSquare}
              radius={14}
              label="People"
              disabled={pending}
              onPress={() => setGroups(false)}
            />
          </View>
          <View className="flex-1">
            <SettingsButton
              tone={groups ? "primary" : "gray"}
              leadingIcon={Users}
              radius={14}
              label="Communities"
              disabled={pending}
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
          <Channels
            attempts={attempts}
            setPending={setPending}
            card={card}
            url={url}
            close={close}
          />
        ) : (
          <MessagesIdentityProvider>
            <View className="mb-3">
              <SettingsCard>{card}</SettingsCard>
            </View>
            <MessageSharePicker
              onPending={setPending}
              postId={postId}
              url={url}
              onSent={close}
            />
          </MessagesIdentityProvider>
        )}
      </Animated.View>
    </View>
  );
}

function Channels({
  attempts,
  setPending,
  url,
  close,
  card,
}: {
  url: string;
  close: () => void;
  attempts: Map<string, string>;
  setPending: (pending: boolean) => void;
  card: React.ReactNode;
}) {
  const { theme, isDark } = useAppTheme();
  const tile = chipRaised(isDark);
  const [caption, setCaption] = useState("");
  const [view, setView] = useState<ReturnType<ChannelShare["snapshot"]>>();
  const [flow] = useReducer(
    (value: ChannelShare) => value,
    undefined,
    () =>
      new ChannelShare({
        attempts,
        inbox: async () => fetchCommunityChatInbox(await options(), "share"),
        channels: async (slug) =>
          fetchCommunityChatChannels(slug, await options(), "share"),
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
      <View className="flex-row items-center gap-3">
        {view.back ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Back"
            disabled={view.busy}
            onPress={() => flow.back()}
          >
            <Gradient3D
              radius={22}
              colors={tile.colors}
              shadows={tile.shadows}
              style={{
                width: 44,
                height: 44,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <ArrowLeft size={20} color={theme.inputText} />
            </Gradient3D>
          </Pressable>
        ) : null}
        {view.community ? (
          <UserAvatar
            size={44}
            radius={14}
            url={view.community.avatarUrl}
            seed={view.community.slug}
          />
        ) : null}
        <View className="min-w-0 flex-1 gap-0.5">
          {view.community ? (
            <Text style={{ color: theme.dividerText }} numberOfLines={1}>
              a/{view.community.slug}
            </Text>
          ) : null}
          <View className="flex-row items-center gap-1">
            {view.channelName ? (
              <Hash size={18} color={theme.inputText} />
            ) : null}
            <Text
              numberOfLines={2}
              style={color}
              accessibilityRole="header"
              className="flex-1 text-base font-semibold"
            >
              {view.channelName ?? view.title}
            </Text>
          </View>
        </View>
      </View>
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
          {card}
          <View className="flex-row items-center gap-2">
            <Eye size={15} color={theme.dividerText} />
            <Text
              className="flex-1 text-xs"
              style={{ color: theme.dividerText }}
            >
              Visible to everyone with channel access
            </Text>
          </View>
          <SettingsInput
            label="Optional caption"
            maxLength={500}
            value={caption}
            onChangeText={setCaption}
            editable={!view.busy}
          />
          <SettingsButton
            block
            radius={15}
            leadingIcon={Send}
            label="Send to channel"
            disabled={view.busy}
            onPress={() => {
              setPending(true);
              void flow.send(url, caption).finally(() => setPending(false));
            }}
          />
        </SettingsCard>
      ) : null}
      {view.rows.length ? (
        <View
          style={{
            flexDirection: "row",
            flexWrap: "wrap",
            columnGap: "3%",
            rowGap: 10,
          }}
        >
          {view.rows.map((row) => (
            <ShareTile
              key={row.id}
              title={row.title}
              subtitle={row.subtitle}
              avatarUrl={row.avatarUrl}
              channel={view.back}
              disabled={view.busy}
              onSelect={() => {
                void flow.choose(row.id);
              }}
            />
          ))}
        </View>
      ) : null}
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
    </View>
  );
}
