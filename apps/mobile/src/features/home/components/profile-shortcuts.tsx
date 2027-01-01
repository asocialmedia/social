import { Image } from "expo-image";
import type { ImageProps } from "expo-image";
import { usePathname, useRouter } from "expo-router";
import { memo, useContext, useEffect, useRef } from "react";
import type { ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { UserAvatar } from "@/components/avatar/user-avatar";
import { Gradient3D } from "@/components/surface/gradient-3d";
import {
  SidebarContent,
  SidebarOpenContext,
} from "@/components/surface/sidebar-motion";
import { useSessionContext } from "@/features/auth/state/session";
import { CommunityAvatar } from "@/features/communities/components/community-avatar";
import type { CommunityData } from "@/features/communities/lib/communities-api";
import { useJoinedCommunities } from "@/features/communities/state/use-joined-communities";
import { DenAvatar } from "@/features/messages/components/den-avatar";
import { conversationKind } from "@/features/messages/lib/conversation-presentation";
import { formatArrivalCount } from "@/features/messages/lib/message-grouping";
import { chip3d } from "@/features/messages/lib/message-recipes";
import type { ConversationRowView } from "@/features/messages/state/conversation-list-store";
import { useConversationList } from "@/features/messages/state/use-messages-data";
import { useUnreadMessageCount } from "@/features/messages/state/use-unread-message-count";
import { useAppTheme } from "@/theme";

import { NAV_ACTIVE_DARK, NAV_ACTIVE_LIGHT } from "./mobile-bottom-nav";

function UnreadBadge({ count }: { count: number }) {
  const { isDark, theme } = useAppTheme();
  if (count <= 0) {
    return null;
  }
  const chip = chip3d(isDark);
  return (
    <View
      style={[
        styles.badge,
        {
          backgroundColor: chip.background,
          borderColor: chip.border,
          boxShadow: chip.shadows,
        },
      ]}
    >
      <Text
        accessibilityLabel={`${count} unread ${count === 1 ? "message" : "messages"}`}
        style={[styles.count, { color: theme.dividerText }]}
      >
        {formatArrivalCount(count)}
      </Text>
    </View>
  );
}

export function MessagesBadge() {
  const { user } = useSessionContext();
  const count = useUnreadMessageCount();
  return user ? (
    <SidebarContent key={user.id}>
      <UnreadBadge count={count} />
    </SidebarContent>
  ) : null;
}

function Shortcut({
  active,
  avatar,
  label,
  onPress,
  unread = 0,
}: {
  active: boolean;
  avatar: ReactNode;
  label: string;
  onPress: () => void;
  unread?: number;
}) {
  const { isDark, theme } = useAppTheme();
  const defaultColor = unread ? theme.inputText : theme.dividerText;
  const selected = isDark ? NAV_ACTIVE_DARK : NAV_ACTIVE_LIGHT;
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityState={{ selected: active }}
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
    >
      {active ? (
        <Gradient3D
          radius={16}
          colors={selected.tint}
          shadows={selected.shadows}
          style={StyleSheet.absoluteFill}
        />
      ) : null}
      {avatar}
      <Text
        numberOfLines={1}
        style={[
          styles.title,
          unread > 0 && styles.unreadTitle,
          {
            color: active ? selected.color : defaultColor,
          },
        ]}
      >
        {label}
      </Text>
      {unread > 0 ? <UnreadBadge count={unread} /> : null}
    </Pressable>
  );
}

// An invisible but mounted drawer still decodes animated chat and community
// icons. Autoplay covers late arrivals. Already loaded images need a command.
export function ShortcutImage(props: ImageProps) {
  const open = useContext(SidebarOpenContext);
  const image = useRef<Image>(null);
  const animated = useRef(false);
  useEffect(() => {
    if (!animated.current || !image.current) {
      return;
    }
    const command = open
      ? image.current.startAnimating()
      : image.current.stopAnimating();
    void command.catch(() => {
      // The native image may have been recycled while the command was queued.
    });
  }, [open]);
  return (
    <Image
      {...props}
      ref={image}
      autoplay={open}
      onLoad={(event) => {
        animated.current = event.source.isAnimated === true;
        props.onLoad?.(event);
      }}
    />
  );
}

const PeerAvatar = memo(UserAvatar);

// Message polls rebuild conversation objects even when only the preview or
// read receipts changed. Compare just the photo and roster used by DenAvatar.
const GroupAvatar = memo(DenAvatar, (previous, next) => {
  const before = previous.conversation;
  const after = next.conversation;
  return (
    previous.size === next.size &&
    previous.mediaAuth?.userId === next.mediaAuth?.userId &&
    previous.mediaAuth?.cookie === next.mediaAuth?.cookie &&
    before.id === after.id &&
    before.avatarMediaId === after.avatarMediaId &&
    before.members.length === after.members.length &&
    before.members.every((member, index) => {
      const current = after.members[index];
      return (
        member.userId === current.userId &&
        member.role === current.role &&
        member.leftAt === current.leftAt &&
        member.user.avatarUrl === current.user.avatarUrl &&
        member.user.username === current.user.username
      );
    })
  );
});

type ChatProps = Pick<
  ConversationRowView,
  "avatarUrl" | "displayName" | "peerId" | "peerUsername" | "unreadCount"
> & {
  active: boolean;
  id: string;
  den: ConversationRowView["conversation"] | null;
  cookie?: string;
  viewerId: string;
  onClose: () => void;
};

function ChatRow({
  active,
  avatarUrl,
  cookie,
  den,
  displayName,
  id,
  onClose,
  peerId,
  peerUsername,
  unreadCount,
  viewerId,
}: ChatProps) {
  const router = useRouter();
  return (
    <Shortcut
      active={active}
      avatar={
        den ? (
          <GroupAvatar
            conversation={den}
            size={32}
            mediaAuth={cookie ? { userId: viewerId, cookie } : null}
          />
        ) : (
          <PeerAvatar
            ImageComponent={ShortcutImage}
            size={32}
            userId={peerId}
            url={avatarUrl}
            username={peerUsername}
          />
        )
      }
      label={displayName}
      unread={unreadCount}
      onPress={() => {
        onClose();
        router.push({
          pathname: "/messages/[conversationId]",
          params: { conversationId: id },
        });
      }}
    />
  );
}
const ChatShortcut = memo(ChatRow);

export function RecentChats({ onClose }: { onClose: () => void }) {
  const { user } = useSessionContext();
  const pathname = usePathname();
  const { rows, mediaAuth } = useConversationList();
  if (!user) {
    return null;
  }
  const chats = [];
  for (const row of rows) {
    if (row.mineUserId !== user.id) {
      continue;
    }
    const { conversation } = row;
    const den = conversationKind(conversation) === "DEN" ? conversation : null;
    chats.push(
      <ChatShortcut
        key={conversation.id}
        id={conversation.id}
        active={pathname === `/messages/${conversation.id}`}
        avatarUrl={row.avatarUrl}
        cookie={
          den && mediaAuth?.userId === user.id ? mediaAuth.cookie : undefined
        }
        den={den}
        displayName={row.displayName}
        peerId={row.peerId}
        peerUsername={row.peerUsername}
        unreadCount={row.unreadCount}
        viewerId={user.id}
        onClose={onClose}
      />
    );
    if (chats.length === 4) {
      break;
    }
  }
  return (
    <SidebarContent key={user.id}>
      {chats.length ? <View style={styles.list}>{chats}</View> : null}
    </SidebarContent>
  );
}

type CommunityProps = Pick<
  CommunityData,
  "accentColor" | "avatarUrl" | "name" | "slug"
> & {
  active: boolean;
  onClose: () => void;
};

function CommunityRow({
  accentColor,
  active,
  avatarUrl,
  name,
  onClose,
  slug,
}: CommunityProps) {
  const router = useRouter();
  return (
    <Shortcut
      active={active}
      avatar={
        <CommunityAvatar
          ImageComponent={ShortcutImage}
          community={{ accentColor, avatarUrl, name, slug }}
          size={32}
        />
      }
      label={`a/${slug}`}
      onPress={() => {
        onClose();
        router.push({ pathname: "/a/[slug]", params: { slug } });
      }}
    />
  );
}
const CommunityShortcut = memo(CommunityRow);

export function JoinedCommunities({ onClose }: { onClose: () => void }) {
  const { user } = useSessionContext();
  const pathname = usePathname();
  const { data } = useJoinedCommunities(user?.id);
  if (!user) {
    return null;
  }
  // A failed refresh can return undefined. Only a confirmed empty list
  // should remove this viewer's existing shortcuts.
  return (
    <SidebarContent key={user.id} pending={data === undefined}>
      {data?.length ? (
        <View style={styles.list}>
          {data
            .slice(0, 8)
            .map(({ id, accentColor, avatarUrl, name, slug }) => (
              <CommunityShortcut
                key={id}
                active={pathname === `/a/${slug}`}
                accentColor={accentColor}
                avatarUrl={avatarUrl}
                name={name}
                slug={slug}
                onClose={onClose}
              />
            ))}
        </View>
      ) : null}
    </SidebarContent>
  );
}
const styles = StyleSheet.create({
  list: { paddingLeft: 16, marginTop: 2, marginBottom: 4, gap: 2 },
  row: {
    minHeight: 46,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 12,
  },
  pressed: { opacity: 0.6 },
  title: { fontFamily: "SofiaProReg", fontSize: 14, flex: 1 },
  unreadTitle: { fontFamily: "SofiaProMed" },
  badge: {
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 9999,
    borderWidth: 1,
    minWidth: 20,
    minHeight: 20,
    paddingHorizontal: 4,
  },
  count: {
    fontFamily: "SofiaProMed",
    fontSize: 10,
    fontVariant: ["tabular-nums"],
    includeFontPadding: false,
  },
});
