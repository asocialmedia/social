import { Image } from "expo-image";
import { useRouter } from "expo-router";
import {
  ChevronRight,
  Eye,
  Flame,
  History,
  MessageCircle,
  ShieldAlert,
} from "lucide-react-native";
import { Pressable, Text, View } from "react-native";

import noSearchImage from "@/assets/images/nosearch.png";
import { SidebarSkeleton } from "@/components/feedback/sidebar-skeleton";
import { ExternalSourceIcon } from "@/features/feed/components/mastodon-icon";
import { formatRelativeDate } from "@/features/feed/lib/feed-types";
import type { FeedPost } from "@/features/feed/lib/feed-types";
import { shareThumbnail } from "@/features/feed/lib/share-thumbnail";
import { usePostHistory } from "@/features/feed/state/use-post-history";
import {
  SettingsCard,
  SettingsDialogIcon,
} from "@/features/settings/components/settings-ui";
import { getApiBaseUrl } from "@/lib/network/api-env";
import { useAppTheme } from "@/theme";

import { formatNumber, getAuraFlameStyle } from "./profile-utils";
import { UserBadge } from "./user-badge";

function RecentPost({
  post,
  onClose,
}: {
  post: FeedPost;
  onClose: () => void;
}) {
  const router = useRouter();
  const { theme } = useAppTheme();
  const thumb = shareThumbnail(getApiBaseUrl(), post);
  const score = (post.external ? post._count?.vote : post.aura) ?? 0;
  const flame = getAuraFlameStyle(score);
  const muted = { color: theme.dividerText };
  return (
    <Pressable
      accessibilityRole="link"
      className="min-h-12 flex-row items-center gap-2 px-2 py-2 active:opacity-60"
      onPress={() => {
        onClose();
        if (post.external) {
          router.push({
            params: { uri: post.external.id },
            pathname: "/external-post",
          });
        } else {
          router.push({
            params: { postId: post.id },
            pathname: "/posts/[postId]",
          });
        }
      }}
    >
      {thumb ? (
        <Image
          source={{ uri: thumb }}
          style={{ width: 48, height: 48, borderRadius: 8 }}
          contentFit="cover"
        />
      ) : null}
      <View className="flex-1 gap-0.5">
        <View className="flex-row items-center gap-1">
          <Text
            className="font-sofiaProSoftMed shrink text-sm"
            numberOfLines={1}
            style={{ color: theme.inputText }}
          >
            {post.user?.displayName || post.user?.username || "Anonymous"}
          </Text>
          {post.external ? (
            <ExternalSourceIcon size={14} source={post.external.source} />
          ) : (
            <UserBadge
              compact
              badge={post.user?.badge}
              badges={post.user?.badges}
              communityRoles={post.user?.communityMemberships}
            />
          )}
        </View>
        {post.moderated ? (
          <View className="flex-row items-center gap-1">
            <ShieldAlert size={14} color={theme.dividerText} />
            <Text
              numberOfLines={1}
              className="font-sofiaProSoft shrink text-sm"
              style={muted}
            >
              This post seemed harmful
            </Text>
          </View>
        ) : (
          <Text
            className="font-sofiaProSoft text-sm"
            style={muted}
            numberOfLines={2}
          >
            {post.content || "View post"}
          </Text>
        )}
        <View className="mt-0.5 flex-row flex-wrap items-center gap-x-2">
          <Text className="font-sofiaProSoft text-xs" style={muted}>
            {formatRelativeDate(post.createdAt)}
          </Text>
          <View className="flex-row items-center gap-0.5">
            <Flame
              size={12}
              color={flame.color}
              fill={flame.filled ? flame.color : "none"}
            />
            <Text className="font-sofiaProSoft text-xs" style={muted}>
              {formatNumber(score)}
            </Text>
          </View>
          <View className="flex-row items-center gap-0.5">
            <MessageCircle size={12} color={theme.dividerText} />
            <Text className="font-sofiaProSoft text-xs" style={muted}>
              {formatNumber(post._count?.comments ?? 0)}
            </Text>
          </View>
          {post.external ? null : (
            <View className="flex-row items-center gap-0.5">
              <Eye size={12} color={theme.dividerText} />
              <Text className="font-sofiaProSoft text-xs" style={muted}>
                {formatNumber(post.viewCount ?? 0)}
              </Text>
            </View>
          )}
        </View>
      </View>
    </Pressable>
  );
}

export function SidebarRecents({
  onClose,
  onOpenHistory,
}: {
  onClose: () => void;
  onOpenHistory?: () => void;
}) {
  const { theme } = useAppTheme();
  const { query, posts, network } = usePostHistory();
  const heading = (
    <>
      <SettingsDialogIcon icon={History} />
      <View className="flex-1">
        <Text
          accessibilityRole="header"
          className="font-sofiaProSoftBold text-sm"
          style={{ color: theme.inputText }}
        >
          Recents
        </Text>
        <Text
          className="font-sofiaProSoft text-xs"
          style={{ color: theme.dividerText }}
        >
          Recently visited posts
        </Text>
      </View>
    </>
  );
  const pending = !network.ready || (query.loading && !query.data);
  return (
    <SettingsCard padded={false} style={{ padding: 8 }}>
      {onOpenHistory ? (
        <Pressable
          accessibilityRole="link"
          accessibilityLabel="Open post history"
          className="min-h-11 flex-row items-center gap-2 px-2 pt-0.5 pb-1"
          onPress={() => {
            onClose();
            onOpenHistory();
          }}
        >
          {heading}
          <ChevronRight size={16} color={theme.dividerText} />
        </Pressable>
      ) : (
        <View className="flex-row items-center gap-2 px-2 pt-0.5 pb-1">
          {heading}
        </View>
      )}
      {pending && !posts.length ? <SidebarSkeleton section="recents" /> : null}
      {query.error ? (
        <Text
          className="font-sofiaProSoft px-2 py-3 text-sm"
          style={{ color: theme.dividerText }}
        >
          Couldn’t load your history.
        </Text>
      ) : null}
      {posts.slice(0, 12).map((post) => (
        <RecentPost key={post.id} post={post} onClose={onClose} />
      ))}
      {!pending && !query.error && !posts.length ? (
        <View className="items-center gap-2 px-3 py-3">
          <Image
            source={noSearchImage}
            style={{ width: 64, height: 64 }}
            contentFit="contain"
          />
          <Text
            className="font-sofiaProSoft text-center text-sm"
            style={{ color: theme.dividerText }}
          >
            Posts you visit will show up here.
          </Text>
        </View>
      ) : null}
    </SettingsCard>
  );
}
