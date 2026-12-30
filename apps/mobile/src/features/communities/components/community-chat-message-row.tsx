// One community chat message row, memoized so a newly arrived message does
// not re-render every mounted row (audit P1-1). The timeline screen passes
// stable callbacks; the row only re-renders when its own message changes.
import type { CommunityChatMessage } from "@asm/messages";
import { isStickerMessagePayload } from "@asm/messages/payload";
import { Image } from "expo-image";
import {
  MoreHorizontal,
  MessagesSquare,
  ChevronRight,
  Pin,
  Reply,
} from "lucide-react-native";
import { memo } from "react";
import type { ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { UserAvatar } from "@/components/avatar/user-avatar";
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
  dividerText,
  grouped,
  onJump,
  startsDay,
  hasThread,
  inputText,
  message,
  onOpenActions,
  onOpenThread,
  onReact,
  showThreadLink,
}: {
  accent: string;
  apiBase: string;
  canReact: boolean;
  active: boolean;
  community: CommunityDetail["community"] | null;
  dividerText: string;
  grouped: boolean;
  onJump: (id: string) => void;
  startsDay: boolean;
  hasThread: boolean;
  inputText: string;
  message: CommunityChatMessage;
  onOpenActions: (message: CommunityChatMessage) => void;
  onOpenThread: (message: CommunityChatMessage) => void;
  onReact: (message: CommunityChatMessage, emoji: string) => void;
  showThreadLink: boolean;
}) {
  const { isDark } = useAppTheme();
  const chip = chip3d(isDark);
  const selectedTone = isDark ? "#49301f" : "#ffe0bc";

  const time = new Date(message.createdAt).toLocaleTimeString([], {
    hour: "numeric",
    minute: "2-digit",
  });
  const handleActions = () => onOpenActions(message);
  let body: ReactNode = null;
  if (message.payload?.type === "text") {
    body = (
      <ChatMessageBody
        style={[styles.messageText, { color: inputText }]}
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
          style={{ height: 192, width: 192 }}
        />
      </SavableSticker>
    );
  } else if (message.deletedAt) {
    body = (
      <Text style={[styles.deletedText, { color: dividerText }]}>
        This message was deleted.
      </Text>
    );
  }
  return (
    <View>
      <View
        className="flex-row items-start gap-2.5 rounded-xl px-2"
        style={{
          paddingVertical: grouped ? 2 : 6,
          marginTop: grouped ? 0 : 6,
          backgroundColor: active ? selectedTone : undefined,
        }}
      >
        <View className="w-9 pt-0.5">
          {grouped ? null : (
            <UserAvatar
              size={36}
              radius={12}
              url={message.sender.avatarUrl}
              username={message.sender.username}
              userId={message.senderId}
            />
          )}
        </View>
        <View className="min-w-0 flex-1 items-start">
          {grouped ? null : (
            <View className="mb-0.5 min-h-5 flex-row items-center gap-1.5 self-stretch">
              <Text
                numberOfLines={1}
                className="font-sofiaProSoftBold shrink text-sm"
                style={{ color: inputText }}
              >
                {userLabel(message)}
              </Text>
              {message.sender.role && community ? (
                <UserBadge
                  communityRoles={[{ community, role: message.sender.role }]}
                />
              ) : null}
              <Text
                className="font-sofiaProSoft text-[11px] tabular-nums"
                style={{ color: dividerText }}
              >
                {startsDay ? `${chatDayLabel(message.createdAt)} · ` : ""}
                {time}
              </Text>
              {message.deletedAt ? null : (
                <Pressable
                  className="ml-auto h-5 w-8 items-end justify-center"
                  hitSlop={8}
                  onPress={handleActions}
                  accessibilityRole="button"
                  accessibilityLabel={`Message actions for ${userLabel(message)} at ${time}`}
                >
                  <MoreHorizontal size={18} color={dividerText} />
                </Pressable>
              )}
            </View>
          )}
          <Pressable
            accessible={grouped}
            accessibilityRole={grouped ? "button" : undefined}
            accessibilityHint={grouped ? "Opens message actions" : undefined}
            onPress={grouped ? handleActions : undefined}
            onLongPress={message.deletedAt ? undefined : handleActions}
            disabled={Boolean(message.deletedAt)}
            className="max-w-full gap-1 active:opacity-70"
          >
            {message.pinned ? (
              <View className="flex-row items-center gap-1">
                <Pin size={13} color={accent} />
                <Text
                  className="font-sofiaProSoftMed text-xs"
                  style={{ color: accent }}
                >
                  Pinned
                </Text>
              </View>
            ) : null}
            {message.replyTo ? (
              <Pressable
                className="min-h-6 max-w-full flex-row items-center gap-1.5"
                accessibilityRole="link"
                accessibilityLabel={`Jump to message from ${message.replyTo.senderName}`}
                onPress={() => {
                  if (message.replyTo) {
                    onJump(message.replyTo.id);
                  }
                }}
              >
                <Reply size={13} color={accent} />
                <Text
                  numberOfLines={1}
                  className="font-sofiaProSoftBold max-w-[40%] text-xs"
                  style={{ color: dividerText }}
                >
                  {message.replyTo.senderName}
                </Text>
                <Text
                  numberOfLines={1}
                  className="font-sofiaProSoft shrink text-xs"
                  style={{ color: dividerText }}
                >
                  {message.replyTo.deleted
                    ? "Original message deleted"
                    : (message.replyTo.content ?? "Message")}
                </Text>
              </Pressable>
            ) : null}
            {body}
            {message.editedAt ? (
              <Text
                className="font-sofiaProSoft text-[11px]"
                style={{ color: dividerText }}
              >
                Edited
              </Text>
            ) : null}
          </Pressable>
          {message.reactions?.length || (showThreadLink && hasThread) ? (
            <View className="mt-1.5 max-w-full flex-row flex-wrap items-center gap-2">
              {message.reactions?.map((reaction) => (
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
                  className="min-h-7 flex-row items-center gap-1.5 rounded-full border px-2.5 active:opacity-70"
                  style={{
                    backgroundColor: reaction.reacted
                      ? selectedTone
                      : chip.background,
                    borderColor: reaction.reacted ? accent : chip.border,
                    boxShadow: chip.shadows,
                  }}
                >
                  <Text style={{ fontSize: 15 }}>{reaction.emoji}</Text>
                  <Text
                    className="font-sofiaProSoftBold text-xs tabular-nums"
                    style={{ color: inputText }}
                  >
                    {reaction.count}
                  </Text>
                </Pressable>
              ))}
              {showThreadLink && hasThread ? (
                <Pressable
                  onPress={() => onOpenThread(message)}
                  accessibilityRole="link"
                  hitSlop={4}
                  className="min-h-7 flex-row items-center gap-1.5 active:opacity-70"
                >
                  <MessagesSquare size={14} color={accent} />
                  <Text
                    className="font-sofiaProSoftMed text-xs"
                    style={{ color: accent }}
                  >
                    View thread
                  </Text>
                  <ChevronRight size={13} color={accent} />
                </Pressable>
              ) : null}
            </View>
          ) : null}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  deletedText: { fontFamily: "SofiaProReg", fontSize: 13, fontStyle: "italic" },
  messageText: { fontFamily: "SofiaProReg", fontSize: 15, lineHeight: 23 },
});

export default memo(CommunityChatMessageRow);
