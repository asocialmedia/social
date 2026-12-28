import { X } from "lucide-react-native";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { UserAvatar } from "@/components/avatar/user-avatar";
import { iconButton, panel3d, themeText } from "@/components/surface/recipes";
import { CommunityAttribution } from "@/features/feed/components/community-attribution";
import { ExternalAddress } from "@/features/feed/components/external-address";
import { ExternalSourceIcon } from "@/features/feed/components/mastodon-icon";
import {
  HNStoryCard,
  CommunityShareCard,
} from "@/features/feed/components/post-embeds";
import { PostLinkEmbeds } from "@/features/feed/components/post-link-embeds";
import { MediaGallery } from "@/features/feed/components/post-media";
import { externalPostView } from "@/features/feed/lib/external-post-view";
import { formatRelativeDate } from "@/features/feed/lib/feed-types";
import { parseStoredEmbeds } from "@/features/feed/lib/link-embeds";
import { BioContent } from "@/features/home/components/bio-content";
import { UserBadge } from "@/features/home/components/user-badge";
import { SHOWS_SCROLL_INDICATOR } from "@/lib/layout/scroll-indicator";
import { getApiBaseUrl } from "@/lib/network/api-env";
import { useAppTheme } from "@/theme";

import type { ReplyTarget } from "../state/composer-store";

export function ResponsePreview({
  onClear,
  replyTo,
}: {
  onClear: () => void;
  replyTo: ReplyTarget;
}) {
  const { isDark } = useAppTheme();
  const text = themeText(isDark);
  const close = iconButton(isDark);
  const panel = panel3d(isDark);
  const source = replyTo.externalSource
    ? externalPostView(replyTo.externalSource)
    : undefined;
  const attachments = source?.explicitContent
    ? []
    : (source?.attachments ?? replyTo.attachments ?? []);
  const embeds = parseStoredEmbeds(
    source?.explicitContent ? null : (source?.embeds ?? replyTo.embeds)
  );
  const apiBase = getApiBaseUrl();
  return (
    <View
      style={[
        styles.card,
        {
          backgroundColor: panel.background,
          borderColor: panel.border,
          boxShadow: panel.shadows,
        },
      ]}
    >
      {replyTo.community ? (
        <CommunityAttribution
          slug={replyTo.community.slug}
          accentColor={replyTo.community.accentColor}
          reason={false}
        />
      ) : null}
      <View style={styles.top}>
        <UserAvatar
          radius={12}
          size={40}
          url={replyTo.avatarUrl}
          username={replyTo.username}
        />
        <View style={styles.body}>
          <Text style={styles.label}>Responding to</Text>
          <View style={styles.head}>
            <Text
              numberOfLines={1}
              style={[styles.name, { color: text.foreground }]}
            >
              {replyTo.displayName?.trim() ||
                replyTo.username ||
                "Unknown author"}
            </Text>
            {replyTo.externalParentUri ? (
              <ExternalSourceIcon source={replyTo.externalSource?.source} />
            ) : (
              <UserBadge
                badge={replyTo.badge}
                badges={replyTo.badges}
                communityRoles={replyTo.communityMemberships}
              />
            )}
            {replyTo.isGust ? (
              <Text
                style={[
                  styles.gustChip,
                  {
                    backgroundColor: isDark ? "#303030" : "#e8e8e8",
                    color: text.muted,
                  },
                ]}
              >
                Gust
              </Text>
            ) : null}
            {replyTo.createdAt ? (
              <Text style={[styles.meta, { color: text.muted }]}>
                · {formatRelativeDate(replyTo.createdAt)}
              </Text>
            ) : null}
          </View>
          {replyTo.externalSource?.author.handle.includes("@") ? (
            <ExternalAddress handle={replyTo.externalSource.author.handle} />
          ) : null}
        </View>
        <Pressable
          accessibilityLabel="Cancel response"
          accessibilityRole="button"
          hitSlop={6}
          onPress={onClear}
          style={({ pressed }) => [
            styles.clear,
            {
              backgroundColor: close.background,
              boxShadow: `${close.shadows}, inset 0 0 0 1px rgba(255,255,255,0.15), inset 0 1px 1px rgba(255,255,255,0.25)`,
              opacity: pressed ? 0.7 : 1,
            },
          ]}
        >
          <X color={close.color} size={16} />
        </Pressable>
      </View>
      {replyTo.content ? (
        <ScrollView
          showsHorizontalScrollIndicator={false}
          nestedScrollEnabled
          style={styles.contentScroll}
          showsVerticalScrollIndicator={SHOWS_SCROLL_INDICATOR}
        >
          <BioContent apiBase={apiBase} bio={replyTo.content} />
        </ScrollView>
      ) : null}
      {attachments.length > 0 ? (
        <View pointerEvents="none" style={styles.attachments}>
          <MediaGallery
            active={false}
            apiBase={apiBase}
            attachments={attachments}
            postId={replyTo.id}
          />
        </View>
      ) : null}
      {replyTo.hnStoryShare ? (
        <HNStoryCard post={{ hnStoryShare: replyTo.hnStoryShare }} />
      ) : null}
      {replyTo.communityShare ? (
        <CommunityShareCard
          post={{
            community: replyTo.community,
            communityShare: replyTo.communityShare,
          }}
        />
      ) : null}
      {embeds.length > 0 ? (
        <PostLinkEmbeds apiBase={apiBase} embeds={embeds} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  attachments: {
    borderRadius: 12,
    marginTop: 10,
    overflow: "hidden",
  },
  body: {
    flex: 1,
    minWidth: 0,
  },
  card: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 14,
  },
  clear: {
    alignItems: "center",
    borderRadius: 16,
    height: 32,
    justifyContent: "center",
    width: 32,
  },
  contentScroll: { marginTop: 10, maxHeight: 208 },
  label: { color: "#f66b15", fontFamily: "SofiaProMed", fontSize: 12 },
  gustChip: {
    borderRadius: 9999,
    fontFamily: "SofiaProBold",
    fontSize: 10,
    overflow: "hidden",
    paddingHorizontal: 6,
  },
  head: {
    alignItems: "center",
    flexDirection: "row",
    gap: 6,
    minWidth: 0,
  },
  meta: {
    fontFamily: "SofiaProReg",
    fontSize: 12,
  },
  name: {
    flexShrink: 1,
    fontFamily: "SofiaProBold",
    fontSize: 14,
  },
  top: {
    alignItems: "center",
    flexDirection: "row",
    gap: 12,
  },
});
