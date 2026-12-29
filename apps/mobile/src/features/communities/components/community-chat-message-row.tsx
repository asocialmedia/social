// One community chat message row, memoized so a newly arrived message does
// not re-render every mounted row (audit P1-1). The timeline screen passes
// stable callbacks; the row only re-renders when its own message changes.
import type { CommunityChatMessage } from "@asm/messages";
import { isStickerMessagePayload } from "@asm/messages/payload";
import { Image } from "expo-image";
import { MoreHorizontal } from "lucide-react-native";
import { memo, useState } from "react";
import type { ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { UserAvatar } from "@/components/avatar/user-avatar";
import { UserBadge } from "@/features/home/components/user-badge";
import { ChatMessageBody } from "@/features/messages/components/message-link-embed";
import { SavableSticker } from "@/features/messages/components/savable-sticker";
import {
  surface3d,
  iconButton3d,
} from "@/features/messages/lib/message-recipes";
import { useAppTheme } from "@/theme";

import type { CommunityDetail } from "../lib/communities-api";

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
  hasThread: boolean;
  inputText: string;
  message: CommunityChatMessage;
  onOpenActions: (message: CommunityChatMessage) => void;
  onOpenThread: (message: CommunityChatMessage) => void;
  onReact: (message: CommunityChatMessage, emoji: string) => void;
  showThreadLink: boolean;
}) {
  const { isDark } = useAppTheme();
  const [hovered, setHovered] = useState(false);
  const restingColor = isDark ? "#343434" : "#f4f6f8";
  const pressedColor = isDark ? "#536164" : "#dce3e8";
  const surface = surface3d(isDark);
  const icon = iconButton3d(isDark);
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
    <Pressable
      accessible={false}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      onLongPress={() => {
        if (!message.deletedAt) {
          onOpenActions(message);
        }
      }}
      style={({ pressed }) => [
        styles.messageRow,
        grouped ? styles.messageRowGrouped : styles.messageRowLeading,
        (active || pressed || hovered) &&
          !message.deletedAt && {
            backgroundColor: isDark ? "#394548" : "#dce3e8",
            borderColor: surface.border,
            boxShadow: surface.shadows,
          },
      ]}
    >
      <View style={styles.messageAvatarSlot}>
        {grouped ? null : (
          <UserAvatar
            size={36}
            radius={15}
            url={message.sender.avatarUrl}
            username={message.sender.username}
          />
        )}
      </View>
      <View style={[styles.messageBody, grouped && styles.messageBodyGrouped]}>
        {grouped ? null : (
          <View style={styles.messageMeta}>
            <Text
              numberOfLines={1}
              style={[styles.senderName, { color: inputText }]}
            >
              {userLabel(message)}
            </Text>
            {message.sender.role && community ? (
              <UserBadge
                communityRoles={[{ community, role: message.sender.role }]}
              />
            ) : null}
            <Text style={[styles.timestamp, { color: dividerText }]}>
              {new Date(message.createdAt).toLocaleTimeString([], {
                hour: "numeric",
                minute: "2-digit",
              })}
            </Text>
            {message.editedAt ? (
              <Text style={[styles.timestamp, { color: dividerText }]}>
                edited
              </Text>
            ) : null}
          </View>
        )}
        {message.replyTo ? (
          <Text
            numberOfLines={1}
            style={[styles.channelTopic, { color: dividerText }]}
          >
            ↳ {message.replyTo.senderName}:{" "}
            {message.replyTo.deleted
              ? "Original message deleted"
              : (message.replyTo.content ?? "Message")}
          </Text>
        ) : null}
        {message.pinned ? (
          <Text style={[styles.staffLabel, { color: accent }]}>
            PINNED MESSAGE
          </Text>
        ) : null}
        {body}
        {message.reactions?.length ? (
          <View style={[styles.row, { flexWrap: "wrap", marginTop: 6 }]}>
            {message.reactions.map((reaction) => (
              <Pressable
                accessibilityLabel={`${reaction.emoji}, ${reaction.count} reactions`}
                accessibilityRole="button"
                accessibilityState={{
                  disabled: !canReact,
                  selected: reaction.reacted,
                }}
                disabled={!canReact}
                key={reaction.emoji}
                onPress={() => onReact(message, reaction.emoji)}
                hitSlop={4}
                style={({ pressed }) => ({
                  backgroundColor: pressed ? pressedColor : restingColor,
                  boxShadow: surface.shadows,
                  borderColor: reaction.reacted ? accent : surface.border,
                  borderRadius: 18,
                  borderWidth: 1,
                  minHeight: 36,
                  paddingHorizontal: 10,
                  paddingVertical: 5,
                  justifyContent: "center",
                })}
              >
                <Text
                  style={{
                    color: inputText,
                    fontFamily: "SofiaProBold",
                    fontSize: 13,
                  }}
                >
                  <Text style={{ fontSize: 16 }}>{reaction.emoji}</Text>{" "}
                  {reaction.count}
                </Text>
              </Pressable>
            ))}
          </View>
        ) : null}
        {showThreadLink && hasThread ? (
          <Pressable
            onPress={() => onOpenThread(message)}
            style={{ paddingVertical: 8 }}
          >
            <Text style={[styles.retryAction, { color: accent }]}>
              View thread →
            </Text>
          </Pressable>
        ) : null}
        {message.deletedAt ? null : (
          <Pressable
            accessibilityLabel="Message actions"
            accessibilityRole="button"
            hitSlop={4}
            onPress={() => onOpenActions(message)}
            style={{
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: icon.background,
              boxShadow: icon.shadows,
              borderRadius: 18,
              minHeight: 36,
              minWidth: 36,
              position: "absolute",
              right: 4,
              top: 4,
            }}
          >
            <MoreHorizontal color={dividerText} size={18} />
          </Pressable>
        )}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  channelTopic: { fontFamily: "SofiaProReg", fontSize: 12, marginTop: 3 },
  deletedText: { fontFamily: "SofiaProReg", fontSize: 13, fontStyle: "italic" },
  messageAvatarSlot: { alignItems: "center", paddingTop: 4, width: 44 },
  messageBody: {
    paddingRight: 52,
    flex: 1,
    gap: 2,
    minHeight: 36,
    justifyContent: "center",
    minWidth: 0,
  },
  messageBodyGrouped: {
    minHeight: 0,
  },
  messageMeta: {
    alignItems: "baseline",
    flexDirection: "row",
    flexWrap: "wrap",
    columnGap: 6,
    rowGap: 2,
    minHeight: 20,
  },
  messageRow: {
    borderWidth: 1,
    borderColor: "transparent",
    borderRadius: 16,
    paddingHorizontal: 8,
    flexDirection: "row",
    gap: 8,
  },
  messageRowGrouped: {
    minHeight: 26,
    paddingVertical: 2,
  },
  messageRowLeading: {
    marginTop: 4,
    minHeight: 46,
    paddingVertical: 5,
  },
  messageText: { fontFamily: "SofiaProReg", fontSize: 15, lineHeight: 22 },
  retryAction: { fontFamily: "SofiaProBold", fontSize: 12 },
  row: { alignItems: "center", flexDirection: "row", gap: 8 },
  senderName: { fontFamily: "SofiaProBold", fontSize: 13, maxWidth: "70%" },
  staffLabel: { fontFamily: "SofiaProBold", fontSize: 11, letterSpacing: 0.5 },
  timestamp: { fontFamily: "SofiaProReg", fontSize: 12 },
});

export default memo(CommunityChatMessageRow);
