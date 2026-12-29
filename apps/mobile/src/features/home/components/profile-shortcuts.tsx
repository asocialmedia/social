import { usePathname, useRouter } from "expo-router";
import type { ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { UserAvatar } from "@/components/avatar/user-avatar";
import { Gradient3D } from "@/components/surface/gradient-3d";
import { authClient } from "@/features/auth/lib/auth-client";
import { useSessionContext } from "@/features/auth/state/session";
import { CommunityAvatar } from "@/features/communities/components/community-avatar";
import { fetchCommunitiesPage } from "@/features/communities/lib/communities-api";
import { fetchConversationList } from "@/features/messages/lib/client";
import { conversationName } from "@/features/messages/lib/conversation-presentation";
import { useProtocolResource } from "@/features/network/state/use-protocol-resource";
import { getApiBaseUrl } from "@/lib/network/api-env";
import { useAppTheme } from "@/theme";

import { NAV_ACTIVE_DARK, NAV_ACTIVE_LIGHT } from "./mobile-bottom-nav";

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
          {
            color: active ? selected.color : defaultColor,
          },
        ]}
      >
        {label}
      </Text>
      {unread > 0 ? (
        <Text
          accessibilityLabel={`${unread} unread messages`}
          style={[styles.count, { color: theme.auxLink }]}
        >
          {unread > 99 ? "99+" : unread}
        </Text>
      ) : null}
    </Pressable>
  );
}

export function RecentChats({ onClose }: { onClose: () => void }) {
  const { user } = useSessionContext();
  const apiBase = getApiBaseUrl();
  const router = useRouter();
  const pathname = usePathname();
  const userId = user?.id;
  const { data } = useProtocolResource(
    `profile-chats:${apiBase}:${userId}`,
    async () => {
      const cookie = await authClient.getCookie();
      if (!cookie || !userId) {
        return [];
      }
      const { items } = await fetchConversationList({ apiBase, cookie });
      return items.slice(0, 4).map(({ conversation, unreadCount }) => {
        const peer =
          conversation.type === "DEN"
            ? null
            : conversation.members.find((member) => member.userId !== userId)
                ?.user;
        return {
          id: conversation.id,
          name: conversationName(conversation, userId),
          avatarUrl: peer?.avatarUrl,
          username: peer?.username,
          unreadCount,
        };
      });
    },
    Boolean(userId),
    30_000,
    60_000
  );
  if (!data?.length) {
    return null;
  }
  return (
    <View style={styles.list}>
      {data.map((chat) => (
        <Shortcut
          key={chat.id}
          active={pathname === `/messages/${chat.id}`}
          avatar={
            <UserAvatar
              size={32}
              seed={chat.id}
              url={chat.avatarUrl}
              username={chat.username}
            />
          }
          label={chat.name}
          unread={chat.unreadCount}
          onPress={() => {
            onClose();
            router.push({
              pathname: "/messages/[conversationId]",
              params: { conversationId: chat.id },
            });
          }}
        />
      ))}
    </View>
  );
}

export function JoinedCommunities({ onClose }: { onClose: () => void }) {
  const { user } = useSessionContext();
  const apiBase = getApiBaseUrl();
  const router = useRouter();
  const pathname = usePathname();
  const { data } = useProtocolResource(
    `community-directory:joined:${apiBase}:${user?.id}`,
    async () => {
      const cookie = await authClient.getCookie();
      if (!cookie) {
        return [];
      }
      const page = await fetchCommunitiesPage(
        { category: "all", query: "", cursor: null, joined: true },
        { apiBase, cookie }
      );
      return page.joined.slice(0, 8);
    },
    Boolean(user),
    60_000,
    120_000
  );
  if (!data?.length) {
    return null;
  }
  return (
    <View style={styles.list}>
      {data.map((community) => (
        <Shortcut
          key={community.id}
          active={pathname === `/a/${community.slug}`}
          avatar={<CommunityAvatar community={community} size={32} />}
          label={`a/${community.slug}`}
          onPress={() => {
            onClose();
            router.push({
              pathname: "/a/[slug]",
              params: { slug: community.slug },
            });
          }}
        />
      ))}
    </View>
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
  count: { fontFamily: "SofiaProMed", fontSize: 12 },
});
