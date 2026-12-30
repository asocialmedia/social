// One community chat message row, memoized so a newly arrived message does
// not re-render every mounted row (audit P1-1). The timeline screen passes
// stable callbacks; the row only re-renders when its own message changes.
import type { CommunityChatMessage, CommunityChatRoom } from "@asm/messages";
import { isStickerMessagePayload } from "@asm/messages/payload";
import { Image } from "expo-image";
import { MoreHorizontal, MessageCircle, Pin, Reply } from "lucide-react-native";
import { memo } from "react";
import type { ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { UserAvatar } from "@/components/avatar/user-avatar";
import { Gradient3D } from "@/components/surface/gradient-3d";
import { navigationPill } from "@/components/surface/navigation-pill";
import { btnSurface, themeText } from "@/components/surface/recipes";
import { UserBadge } from "@/features/home/components/user-badge";
import { ChatMessageBody } from "@/features/messages/components/message-link-embed";
import { SavableSticker } from "@/features/messages/components/savable-sticker";
import { chip3d } from "@/features/messages/lib/message-recipes";
import { useAppTheme } from "@/theme";

import type { CommunityDetail } from "../lib/communities-api";
import { chatDayLabel } from "../lib/community-chat-groups";

function userLabel(message: CommunityChatMessage): string {
  return message.sender.displayName.trim() || message.sender.username;
}

function CommunityChatMessageRow({
  accent,
  apiBase,
  canReact,
  active,
  community,
  grouped,
  onJump,
  startsDay,
  thread,
  message,
  onOpenActions,
  onOpenThread,
  onReact,
  wide,
}: {
  accent: string;
  apiBase: string;
  canReact: boolean;
  active: boolean;
  community: CommunityDetail["community"] | null;
  grouped: boolean;
  onJump: (id: string) => void;
  startsDay: boolean;
  thread?: Pick<CommunityChatRoom, "id" | "name" | "nextSequence">;
  message: CommunityChatMessage;
  onOpenActions: (message: CommunityChatMessage) => void;
  onOpenThread: (roomId: string) => void;
  onReact: (message: CommunityChatMessage, emoji: string) => void;
  wide: boolean;
}) {
  const { isDark } = useAppTheme();
  const chip = chip3d(isDark);
  const { foreground, muted } = themeText(isDark);
  const selected = navigationPill(isDark);
  const neutral = btnSurface(isDark).resting;

  const time = new Date(message.createdAt).toLocaleTimeString([], {
    hour: "numeric",
    minute: "2-digit",
  });
  const handleActions = () => onOpenActions(message);
  let body: ReactNode = null;
  if (message.payload?.type === "text") {
    body = (
      <ChatMessageBody
        style={[styles.messageText, { color: foreground }]}
        content={message.payload.content}
      />
    );
  } else if (message.payload && isStickerMessagePayload(message.payload)) {
    body = (
      <SavableSticker
        canSave
        mediaId={message.payload.sticker.mediaId}
        messageId={message.id}
        source="community"
      >
        <Image
          source={{
            uri: `${apiBase}/api/communities/chat/stickers/${message.id}`,
          }}
          contentFit="contain"
          style={{ aspectRatio: 1, maxWidth: "100%", width: 192 }}
        />
      </SavableSticker>
    );
  } else if (message.deletedAt) {
    body = (
      <Text style={[styles.deletedText, { color: muted }]}>
        This message was deleted.
      </Text>
    );
  }
  return (
    <View>
      {startsDay ? (
        <Text
          className="font-sofiaProSoftMed my-[10px] text-center text-[11px]"
          style={{ color: muted }}
        >
          {chatDayLabel(message.createdAt)}
        </Text>
      ) : null}
      <View
        className="flex-row items-start gap-[8px] rounded-2xl px-[9px]"
        style={{
          paddingVertical: grouped ? 2 : 6,
          minHeight: 40,
          marginTop: grouped ? 0 : 6,
        }}
      >
        {active ? (
          <Gradient3D
            radius={16}
            colors={isDark ? ["#536164", "#394548"] : ["#f7fafc", "#dce3e8"]}
            shadows={
              isDark
                ? "inset 0 0 0 1px #0005, inset 0 0 0 2px #fff4, inset 0 3px 4px #fff2, 0 1px 3px #0003"
                : "inset 0 0 0 1px #0002, inset 0 0 0 2px #fffd, 0 1px 3px #0001"
            }
            style={StyleSheet.absoluteFill}
          />
        ) : null}
        <View className="w-[44px] items-center pt-[2px]">
          {grouped ? null : (
            <UserAvatar
              size={36}
              url={message.sender.avatarUrl}
              username={message.sender.username}
              userId={message.senderId}
            />
          )}
          {grouped && active ? (
            <Text
              className="font-sofiaProSoft text-[10px] tabular-nums"
              style={{ color: muted }}
            >
              {time}
            </Text>
          ) : null}
        </View>
        <View className="min-w-0 flex-1 items-start justify-center self-stretch pr-[34px]">
          {grouped ? null : (
            <View className="mb-[2px] min-h-[20px] flex-row flex-wrap items-center gap-x-[6px] gap-y-[2px] self-stretch">
              <Text
                numberOfLines={1}
                className="font-sofiaProSoftBold max-w-full text-[13px]"
                style={{ color: foreground }}
              >
                {userLabel(message)}
              </Text>
              {message.sender.role &&
              message.sender.role !== "PARTICIPANT" &&
              community ? (
                <UserBadge
                  compact
                  communityRoles={[{ community, role: message.sender.role }]}
                />
              ) : null}
              {wide ? (
                <Text
                  numberOfLines={1}
                  className="font-sofiaProSoft max-w-full text-[10px]"
                  style={{ color: muted }}
                >
                  @{message.sender.username}
                </Text>
              ) : null}
              <Text
                className="font-sofiaProSoft text-[10px] tabular-nums"
                style={{ color: muted }}
              >
                {time}
              </Text>
              {message.editedAt ? (
                <Text
                  className="font-sofiaProSoft text-[10px]"
                  style={{ color: muted }}
                >
                  edited
                </Text>
              ) : null}
            </View>
          )}
          {message.replyTo ? (
            <Pressable
              className="mb-[6px] max-w-full flex-row items-center gap-[6px] active:opacity-70"
              accessibilityRole="link"
              accessibilityLabel={`Jump to message from ${message.replyTo.senderName}`}
              hitSlop={4}
              onPress={() => {
                if (message.replyTo) {
                  onJump(message.replyTo.id);
                }
              }}
            >
              <Reply size={12} color={muted} />
              <Text
                numberOfLines={1}
                className="font-sofiaProSoftBold max-w-[40%] text-[12px]"
                style={{ color: muted }}
              >
                {message.replyTo.senderName}
              </Text>
              <Text
                numberOfLines={1}
                className="font-sofiaProSoft shrink text-[12px]"
                style={{ color: muted }}
              >
                {message.replyTo.deleted
                  ? "Original message deleted"
                  : (message.replyTo.content ?? "Message")}
              </Text>
            </Pressable>
          ) : null}
          {message.pinned ? (
            <View className="mb-[4px] flex-row items-center gap-[4px]">
              <Pin size={10} color={muted} />
              <Text
                className="font-sofiaProSoft text-[10px]"
                style={{ color: muted }}
              >
                Pinned message
              </Text>
            </View>
          ) : null}
          <Pressable
            accessible={grouped}
            accessibilityRole={grouped ? "button" : undefined}
            accessibilityHint={grouped ? "Opens message actions" : undefined}
            onPress={grouped ? handleActions : undefined}
            onLongPress={message.deletedAt ? undefined : handleActions}
            disabled={Boolean(message.deletedAt)}
            className="max-w-full active:opacity-70"
          >
            {body}
          </Pressable>
          {message.reactions?.length ? (
            <View className="mt-[6px] max-w-full flex-row flex-wrap gap-[6px]">
              {message.reactions.map((reaction) => (
                <Pressable
                  key={reaction.emoji}
                  accessibilityRole="button"
                  accessibilityLabel={`${reaction.emoji}, ${reaction.count} ${reaction.count === 1 ? "reaction" : "reactions"}`}
                  accessibilityState={{
                    selected: reaction.reacted,
                    disabled: !canReact,
                  }}
                  disabled={!canReact}
                  hitSlop={4}
                  onPress={() => onReact(message, reaction.emoji)}
                  className="active:scale-95"
                >
                  <Gradient3D
                    colors={reaction.reacted ? selected.tint : neutral.colors}
                    shadows={
                      reaction.reacted ? selected.shadows : neutral.shadows
                    }
                    style={styles.reaction}
                  >
                    <Text style={{ fontSize: 14 }}>{reaction.emoji}</Text>
                    <Text
                      className={
                        reaction.reacted
                          ? "font-sofiaProSoftBold text-[12px] tabular-nums"
                          : "font-sofiaProSoftMed text-[12px] tabular-nums"
                      }
                      style={{
                        color: reaction.reacted ? selected.color : muted,
                      }}
                    >
                      {reaction.count}
                    </Text>
                  </Gradient3D>
                </Pressable>
              ))}
            </View>
          ) : null}
          {thread ? (
            <Pressable
              onPress={() => onOpenThread(thread.id)}
              accessibilityRole="link"
              hitSlop={4}
              className="mt-[8px] max-w-full flex-row items-center gap-[6px] rounded-full border px-[10px] py-[6px] active:opacity-70"
              style={{
                backgroundColor: chip.background,
                borderColor: chip.border,
                boxShadow: chip.shadows,
              }}
            >
              <MessageCircle size={14} color={accent} />
              <Text
                className="font-sofiaProSoftMed shrink text-[11px]"
                style={{ color: accent }}
              >
                {thread.name} · {thread.nextSequence}{" "}
                {thread.nextSequence === "1" ? "reply" : "replies"}
              </Text>
            </Pressable>
          ) : null}
        </View>
        {message.deletedAt ? null : (
          <Pressable
            className="absolute items-center justify-center active:opacity-50"
            style={{ right: 0, top: 0, width: 40, height: 40 }}
            onPress={handleActions}
            accessibilityRole="button"
            accessibilityLabel={`Message actions for ${userLabel(message)} at ${time}`}
          >
            <MoreHorizontal size={16} color={muted} />
          </Pressable>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  deletedText: { fontFamily: "SofiaProReg", fontSize: 13, fontStyle: "italic" },
  messageText: {
    fontFamily: "SofiaProReg",
    fontSize: 15,
    lineHeight: 24,
    opacity: 0.9,
  },
  reaction: {
    flexDirection: "row",
    gap: 6,
    minHeight: 28,
    paddingHorizontal: 10,
  },
});

export default memo(CommunityChatMessageRow);
