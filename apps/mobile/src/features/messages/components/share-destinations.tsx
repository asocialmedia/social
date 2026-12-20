import { sendChannelShare, ChannelShare, shareExcerpt } from "@asm/messages";
import type { ShareAuthor } from "@asm/messages";
import { useShareSelection, targetKey } from "@asm/ui/lib/use-share-selection";
import type { ShareSelection } from "@asm/ui/lib/use-share-selection";
import { randomUUID } from "expo-crypto";
import { Image } from "expo-image";
import {
  ArrowLeft,
  X,
  Hash,
  Send,
  Users,
  MessagesSquare,
} from "lucide-react-native";
import { useEffect, useReducer, useState } from "react";
import {
  ScrollView,
  Pressable,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import Animated, { FadeInDown, ReduceMotion } from "react-native-reanimated";

import { UserAvatar } from "@/components/avatar/user-avatar";
import { toast } from "@/components/feedback/toast";
import { Gradient3D } from "@/components/surface/gradient-3d";
import { authClient } from "@/features/auth/lib/auth-client";
import { useSessionContext } from "@/features/auth/state/session";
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
import {
  useMessagesIdentity,
  MessagesIdentityProvider,
} from "../state/message-identity";
import {
  sharePostToConversation,
  MessageSharePicker,
} from "./message-share-picker";
import { ShareTile } from "./share-tile";

async function options() {
  return { apiBase: getApiBaseUrl(), cookie: await authClient.getCookie() };
}
const uuid = randomUUID;
const sendChannel: Parameters<typeof sendChannelShare>[2] = async (
  slug,
  id,
  input
) => sendCommunityChatMessage(slug, id, input, await options());
interface Props {
  attempts: Map<string, string>;
  pending: boolean;
  setPending: (pending: boolean) => void;
  postId?: string;
  author?: ShareAuthor;
  preview: string;
  thumbnail?: string | null;
  url: string;
  close: () => void;
}
export function ShareDestinations(props: Props) {
  return (
    <MessagesIdentityProvider>
      <Destinations {...props} />
    </MessagesIdentityProvider>
  );
}
function Destinations({
  postId,
  author,
  preview,
  thumbnail,
  url,
  close,
  attempts,
  pending,
  setPending,
}: Props) {
  const { theme, isDark } = useAppTheme();
  const chip = chipRaised(isDark);
  const { height } = useWindowDimensions();
  const { user } = useSessionContext();
  const { privateKey } = useMessagesIdentity();
  const [groups, setGroups] = useState(false);
  const selection = useShareSelection(
    async (target, caption) => {
      if (target.slug) {
        return sendChannelShare(
          attempts,
          uuid,
          sendChannel,
          target.slug,
          target.id,
          url,
          caption
        );
      }
      if (!privateKey || !user) {
        throw new Error("Messages locked");
      }
      return sharePostToConversation({
        postId,
        url,
        caption,
        privateKey,
        senderId: user.id,
        recipientId: target.id,
        options: await options(),
      });
    },
    setPending,
    (count) => {
      toast({
        title: count === 1 ? "Post shared" : `Shared to ${count} chats`,
      });
      close();
    }
  );
  const { targets, failed, progress } = selection;
  let action =
    targets.length === 1 ? "Send post" : `Send to ${targets.length} chats`;
  if (failed) {
    action = `Retry · ${targets.length}`;
  }
  if (pending) {
    action = `Sending ${progress} of ${targets.length}`;
  }
  const card = (
    <SettingsCard style={{ gap: 10, padding: 12 }}>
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
              colors={chip.colors}
              shadows={chip.shadows}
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
      <View className="gap-2">
        <Text
          numberOfLines={3}
          className="text-sm leading-5"
          style={{ color: theme.inputText }}
        >
          {shareExcerpt(preview)}
        </Text>
        {thumbnail ? (
          <Image
            source={{ uri: thumbnail }}
            style={{ width: "100%", height: 160, borderRadius: 12 }}
            contentFit="cover"
          />
        ) : null}
      </View>
    </SettingsCard>
  );
  return (
    <View className="gap-3">
      <ScrollView
        nestedScrollEnabled
        keyboardShouldPersistTaps="handled"
        style={{
          maxHeight: Math.max(200, height - (targets.length ? 485 : 310)),
        }}
        contentContainerStyle={{ gap: 12, padding: 3 }}
      >
        {card}
        {communityChatUiEnabled ? (
          <View className="flex-row gap-2">
            {["People", "Communities"].map((label, index) => (
              <View key={label} style={{ flex: 1 }}>
                <SettingsButton
                  block
                  selected={groups === Boolean(index)}
                  disabled={pending}
                  label={label}
                  size="sm"
                  tone={groups === Boolean(index) ? "primary" : "gray"}
                  leadingIcon={index ? Users : MessagesSquare}
                  onPress={() => setGroups(Boolean(index))}
                />
              </View>
            ))}
          </View>
        ) : null}
        <Animated.View
          key={String(groups)}
          entering={FadeInDown.duration(170).reduceMotion(ReduceMotion.System)}
        >
          {groups ? (
            <Channels selection={selection} pending={pending} />
          ) : (
            <MessageSharePicker selection={selection} pending={pending} />
          )}
        </Animated.View>
      </ScrollView>
      {targets.length ? (
        <Animated.View
          entering={FadeInDown.duration(190).reduceMotion(ReduceMotion.System)}
          style={{
            gap: 10,
            borderTopWidth: 1,
            borderColor: theme.cardBorder,
            paddingTop: 10,
          }}
        >
          <ScrollView
            horizontal
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ gap: 8, padding: 3 }}
            showsHorizontalScrollIndicator={false}
          >
            {targets.map((t) => (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Remove ${t.label}`}
                key={targetKey(t)}
                disabled={pending}
                onPress={() => selection.toggle(t)}
              >
                <Gradient3D
                  radius={22}
                  colors={chip.colors}
                  shadows={chip.shadows}
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 7,
                    padding: 5,
                    paddingRight: 12,
                    maxWidth: 240,
                  }}
                >
                  <UserAvatar size={28} url={t.avatarUrl} seed={t.label} />
                  <Text
                    numberOfLines={1}
                    style={{
                      flexShrink: 1,
                      color: theme.inputText,
                      fontFamily: "SofiaProMed",
                    }}
                  >
                    {t.label}
                  </Text>
                  <X color={theme.inputText} size={14} />
                </Gradient3D>
              </Pressable>
            ))}
          </ScrollView>
          {selection.hasChannels ? (
            <Text
              style={{
                fontSize: 12,
                color: theme.dividerText,
                fontFamily: "SofiaProReg",
              }}
            >
              Everyone with channel access can see the post and caption.
            </Text>
          ) : null}
          {failed ? (
            <Text
              accessibilityRole="alert"
              style={{ color: theme.errorBannerText }}
            >
              Couldn’t send to {failed}. Only unsent chats remain selected.
            </Text>
          ) : null}
          <SettingsInput
            label="Optional caption"
            hideLabel
            placeholder="Add a caption…"
            editable={!pending}
            maxLength={500}
            value={selection.caption}
            onChangeText={(value) => selection.setCaption(value)}
          />
          <SettingsButton
            block
            leadingIcon={Send}
            loading={pending}
            label={action}
            onPress={() => {
              void selection.submit();
            }}
          />
        </Animated.View>
      ) : null}
    </View>
  );
}

function Channels({
  selection,
  pending,
}: {
  selection: ShareSelection;
  pending: boolean;
}) {
  const { theme, isDark } = useAppTheme();
  const tile = chipRaised(isDark);
  const [view, setView] = useState<ReturnType<ChannelShare["snapshot"]>>();
  const [flow] = useReducer(
    (value: ChannelShare) => value,
    undefined,
    () =>
      new ChannelShare({
        inbox: async () => fetchCommunityChatInbox(await options(), "share"),
        channels: async (slug) =>
          fetchCommunityChatChannels(slug, await options(), "share"),
        update: setView,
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
            disabled={pending || view.busy}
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
              selected={
                view.community &&
                selection.state({ slug: view.community.slug, id: row.id })
                  .selected
              }
              delivered={
                view.community &&
                selection.state({ slug: view.community.slug, id: row.id })
                  .delivered
              }
              disabled={
                pending ||
                view.busy ||
                Boolean(
                  view.community &&
                  selection.state({ slug: view.community.slug, id: row.id })
                    .delivered
                )
              }
              onSelect={() => {
                if (view.community) {
                  selection.toggle({
                    slug: view.community.slug,
                    id: row.id,
                    label: `a/${view.community.slug} · ${row.title}`,
                    avatarUrl: row.avatarUrl,
                  });
                } else {
                  void flow.choose(row.id);
                }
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
