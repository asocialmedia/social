import type { CommunityChatMessage } from "@asm/messages";
import { QUICK_MESSAGE_REACTIONS } from "@asm/messages";
import {
  Flag,
  Ban,
  Link2,
  MessageCircle,
  Pencil,
  Pin,
  Reply,
  Trash2,
} from "lucide-react-native";
import { useRef, useState, memo } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { surface3d } from "@/features/messages/lib/message-recipes";
// Native port of web's CommunityChatMessageActions
// (apps/web/src/components/communities/page/community-chat-message-actions.tsx).
// Web renders a dropdown anchored to the message row; native renders the same
// items inside the message-actions DialogPanel (bottom-sheet adaptation):
// quick reactions, Reply, Start a thread, Copy message link, Pin/Unpin
// (staff), Edit (own), Delete (own or staff). Same gating props as web.
import { SafetyDialog } from "@/features/settings/components/safety-dialog";
import { useAppTheme } from "@/theme";

import { CommunityControl } from "./community-control";

export interface CommunityChatMessageActionGating {
  canManage: boolean;
  canSend: boolean;
  hasThread: boolean;
  isOwn: boolean;
  pinned: boolean;
  threadId: string | null;
}

function CommunityChatMessageActions({
  accent,
  gating,
  message,
  onBlocked,
  onCopyLink,
  onDelete,
  onEdit,
  onPin,
  onReact,
  onReply,
  onStartThread,
}: {
  accent: string;
  gating: CommunityChatMessageActionGating;
  message: CommunityChatMessage;
  onBlocked: () => void;
  onCopyLink: () => void;
  onDelete: () => void;
  onEdit: () => void;
  onPin: () => void;
  onReact: (emoji: string) => void;
  onReply: () => void;
  onStartThread: () => void;
}) {
  const { theme, isDark } = useAppTheme();
  const blocked = useRef(false);
  const [safety, setSafety] = useState<"report" | "block" | null>(null);
  const surface = surface3d(isDark);
  // Web gates per item: only reacting, replying, threading and editing need
  // send access. Copy link, staff Pin and Delete stay available, so a
  // moderator can still manage a read-only channel.
  return (
    <>
      {gating.canSend ? null : (
        <Text style={[styles.note, { color: theme.dividerText }]}>
          Join this community to reply or react.
        </Text>
      )}
      {gating.canSend ? (
        <View style={styles.reactions}>
          {QUICK_MESSAGE_REACTIONS.map((emoji) => (
            <CommunityControl
              kind="reaction"
              label={`React ${emoji}`}
              key={emoji}
              selected={
                message.reactions?.some(
                  (item) => item.emoji === emoji && item.reacted
                ) ?? false
              }
              onPress={() => onReact(emoji)}
            >
              <Text style={styles.reactionEmoji}>{emoji}</Text>
            </CommunityControl>
          ))}
        </View>
      ) : null}
      <View
        style={{
          backgroundColor: isDark ? "#242424" : "#ffffff",
          borderRadius: 16,
          boxShadow: surface.shadows,
          borderWidth: 1,
          borderColor: surface.border,
          padding: 4,
        }}
      >
        {gating.canSend ? (
          <>
            <ActionRow
              icon={<Reply color={accent} size={18} />}
              label="Reply"
              onPress={onReply}
            />
            {!gating.threadId && !gating.hasThread ? (
              <ActionRow
                icon={<MessageCircle color={accent} size={18} />}
                label="Start a thread"
                onPress={onStartThread}
              />
            ) : null}
          </>
        ) : null}
        <ActionRow
          icon={<Link2 color={accent} size={18} />}
          label="Copy message link"
          messageId={message.id}
          onPress={onCopyLink}
        />
        {gating.isOwn ? null : (
          <>
            <ActionRow
              icon={<Flag color={accent} size={18} />}
              label="Report message"
              onPress={() => setSafety("report")}
            />
            <ActionRow
              icon={<Ban color={accent} size={18} />}
              label="Block account"
              onPress={() => setSafety("block")}
            />
          </>
        )}
        {safety ? (
          <SafetyDialog
            onBlocked={() => {
              blocked.current = true;
            }}
            block={safety === "block"}
            close={() => {
              setSafety(null);
              if (blocked.current) {
                blocked.current = false;
                onBlocked();
              }
            }}
            target={{
              kind: "chat",
              id: message.id,
              authorId: message.senderId,
              account: message.sender,
              label: `Message from @${message.sender.username}`,
            }}
          />
        ) : null}
        {gating.canManage ? (
          <ActionRow
            icon={<Pin color={accent} size={18} />}
            label={gating.pinned ? "Unpin message" : "Pin message"}
            onPress={onPin}
          />
        ) : null}
        {gating.isOwn && gating.canSend ? (
          <ActionRow
            icon={<Pencil color={accent} size={18} />}
            label="Edit message"
            onPress={onEdit}
          />
        ) : null}
      </View>
      {gating.isOwn || gating.canManage ? (
        <ActionRow
          destructive
          icon={<Trash2 color={theme.errorBannerText} size={18} />}
          label="Delete message"
          onPress={onDelete}
        />
      ) : null}
    </>
  );
}

function ActionRow({
  destructive,
  icon,
  label,
  messageId,
  onPress,
}: {
  destructive?: boolean;
  icon: React.ReactNode;
  label: string;
  messageId?: string;
  onPress: () => void;
}) {
  const { theme, isDark } = useAppTheme();
  const dangerHighlight = isDark ? "#582c2c" : "#ffe1e1";
  const [hovered, setHovered] = useState(false);
  return (
    <Pressable
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      accessibilityLabel={messageId ? `${label}, ${messageId}` : label}
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [
        styles.actionRow,
        (pressed || hovered) && {
          backgroundColor: isDark ? "#394548" : "#dce3e8",
          boxShadow: surface3d(isDark).shadows,
        },
        destructive && {
          marginTop: 10,
          backgroundColor:
            pressed || hovered ? dangerHighlight : "rgba(239,68,68,0.07)",
          borderColor: "rgba(239,68,68,0.21)",
          borderWidth: 1,
        },
      ]}
    >
      {icon}
      <Text
        style={[
          styles.actionLabel,
          { color: destructive ? theme.errorBannerText : theme.inputText },
        ]}
      >
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  actionLabel: { fontFamily: "SofiaProBold", fontSize: 15 },
  actionRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: 12,
    minHeight: 44,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  note: { fontFamily: "SofiaProReg", fontSize: 12 },
  reactionEmoji: { fontSize: 21 },
  reactions: {
    flexDirection: "row",
    justifyContent: "space-between",
    flexWrap: "wrap",
    rowGap: 6,
    marginBottom: 16,
    marginTop: 2,
  },
});

export default memo(CommunityChatMessageActions);
