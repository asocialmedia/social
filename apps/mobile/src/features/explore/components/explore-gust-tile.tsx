import { useRecyclingState } from "@shopify/flash-list";
import { Image } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import { Eye, Flame, Heart, MessageSquare } from "lucide-react-native";
import {
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";

import noMediaImage from "@/assets/images/nomedia.png";
import { UserAvatar } from "@/components/avatar/user-avatar";
import { AiGeneratedBadge } from "@/features/feed/components/ai-generated-badge";
import { ConcealedMediaCover } from "@/features/feed/components/concealed-media-cover";
import type { FeedPost } from "@/features/feed/lib/feed-types";
import { videoPosterUrl } from "@/features/feed/lib/media-url";
import { getAuraFlameStyle } from "@/features/home/components/profile-utils";
import { UserBadge } from "@/features/home/components/user-badge";
import { imageCachePolicy } from "@/lib/cache/image-cache";
import { formatNumber } from "@/lib/format/format-number";
import { getApiBaseUrl } from "@/lib/network/api-env";

import { gustRailWidth } from "../lib/explore-skeleton-layout";
import { ExploreBadge } from "./explore-badge";
import { LoadingGustTile } from "./explore-skeleton";

export function ExploreGustTile({
  isGrid,
  onPress,
  post,
}: {
  isGrid?: boolean;
  onPress: () => void;
  post: FeedPost;
}) {
  const { width } = useWindowDimensions();
  const media = post.attachments?.find(
    (attachment) => attachment.type === "VIDEO"
  );
  const imageUrl = media ? videoPosterUrl(getApiBaseUrl(), media) : null;
  const [posterReady, setPosterReady] = useRecyclingState(false, [
    post.id,
    post.external?.revision,
    imageUrl,
  ]);
  const [posterFailed, setPosterFailed] = useRecyclingState(false, [
    post.id,
    post.external?.revision,
    imageUrl,
  ]);
  // Web's grid and rail both drop a moderated gust entirely.
  if (!media || post.moderated) {
    return null;
  }
  const missingPoster = posterFailed || !imageUrl;
  const aura = post.aura ?? 0;
  const { external } = post;
  const flame = getAuraFlameStyle(aura);
  const author = post.user?.displayName || post.user?.username || "Anonymous";
  const leftCount = external ? external.upstreamCounts.replies : post.viewCount;
  const rightCount = external ? external.upstreamCounts.likes : aura;
  const LeftIcon = external ? MessageSquare : Eye;
  const RightIcon = external ? Heart : Flame;
  const muted = "rgba(255,255,255,0.7)";
  const provider = external?.source === "mastodon" ? "Mastodon" : "Bluesky";
  const label = external ? `${provider} Gust` : "Gust";
  return (
    <Pressable
      accessibilityLabel={`Open ${label} by ${author}`}
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [
        styles.gustTile,
        isGrid ? styles.gustTileGrid : { width: gustRailWidth(width) },
        {
          backgroundColor: "#171717",
          opacity: pressed ? 0.88 : 1,
        },
      ]}
    >
      {post.explicitContent ? (
        <ConcealedMediaCover
          accessibilityLabel="Blurred explicit media preview"
          apiBase={getApiBaseUrl()}
          media={media}
        />
      ) : (
        <>
          {!posterReady && !missingPoster && <LoadingGustTile overlay />}
          <Image
            cachePolicy={missingPoster ? "none" : imageCachePolicy(imageUrl)}
            recyclingKey={imageUrl ?? media.id}
            contentFit={missingPoster ? "contain" : "cover"}
            source={missingPoster ? noMediaImage : { uri: imageUrl }}
            style={styles.gustImage}
            onError={() => {
              setPosterFailed(true);
              setPosterReady(true);
            }}
            onLoadEnd={() => setPosterReady(true)}
          />
        </>
      )}
      <ExploreBadge
        kind="gust"
        source={external?.source}
        style={styles.gustBadge}
      />
      <LinearGradient
        colors={["transparent", "rgba(0,0,0,0.4)", "rgba(0,0,0,0.9)"]}
        style={styles.gustOverlay}
      >
        <AiGeneratedBadge inline media={media} />
        <View style={styles.gustAuthorRow}>
          <UserAvatar size={24} url={post.user?.avatarUrl} seed={post.userId} />
          <View style={styles.gustAuthorCopy}>
            <Text numberOfLines={1} style={styles.gustAuthorName}>
              {author}
            </Text>
            <Text numberOfLines={1} style={styles.gustUsername}>
              @{post.user?.username || "unknown"}
            </Text>
          </View>
        </View>
        {!external && (
          <UserBadge
            badge={post.user?.badge}
            badges={post.user?.badges}
            communityRoles={post.user?.communityMemberships}
          />
        )}
        {post.content ? (
          <Text numberOfLines={isGrid ? 2 : 1} style={styles.gustContent}>
            {post.content}
          </Text>
        ) : null}
        <View style={styles.gustMetrics}>
          <View style={styles.gustMetric}>
            <LeftIcon color={muted} size={12} />
            <Text style={styles.gustMetricText}>
              {formatNumber(leftCount ?? 0)}
            </Text>
          </View>
          <View style={styles.gustMetric}>
            <RightIcon
              color={external ? muted : flame.color}
              fill={!external && flame.filled ? flame.color : "transparent"}
              size={12}
            />
            <Text style={styles.gustMetricText}>
              {formatNumber(rightCount ?? 0)}
            </Text>
          </View>
        </View>
      </LinearGradient>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  gustAuthorCopy: { flex: 1, minWidth: 0 },
  gustAuthorName: {
    color: "#ffffff",
    fontFamily: "SofiaProMed",
    fontSize: 12,
  },
  gustAuthorRow: { alignItems: "center", flexDirection: "row", gap: 6 },
  gustBadge: { left: 8, position: "absolute", top: 8 },
  gustContent: {
    color: "rgba(255,255,255,0.8)",
    fontFamily: "SofiaProReg",
    fontSize: 11,
    marginTop: 4,
  },
  gustImage: { height: "100%", position: "absolute", width: "100%" },
  gustMetric: { alignItems: "center", flexDirection: "row", gap: 3 },
  gustMetricText: {
    color: "rgba(255,255,255,0.7)",
    fontFamily: "SofiaProReg",
    fontSize: 10,
  },
  gustMetrics: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginTop: 6,
  },
  gustOverlay: {
    bottom: 0,
    left: 0,
    padding: 10,
    paddingTop: 24,
    position: "absolute",
    right: 0,
  },
  gustTile: {
    aspectRatio: 9 / 16,
    borderRadius: 16,
    overflow: "hidden",
    position: "relative",
  },
  gustTileGrid: {
    marginBottom: 16,
    width: "100%",
  },
  gustUsername: {
    color: "rgba(255,255,255,0.7)",
    fontFamily: "SofiaProReg",
    fontSize: 10,
    marginTop: 1,
  },
});
