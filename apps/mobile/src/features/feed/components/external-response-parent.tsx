import type { ExternalPost } from "@asm/protocols/contracts";
import { mastodonActorForPost } from "@asm/protocols/discovery";
import { useRouter } from "expo-router";
import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import Animated from "react-native-reanimated";

import { useSkeletonPulse } from "@/components/feedback/use-skeleton-pulse";
import { useSessionContext } from "@/features/auth/state/session";
import { useProtocolResource } from "@/features/network/state/use-protocol-resource";
import { useAppTheme } from "@/theme";

import { cachedExternalPost } from "../lib/external-cache";
import { readExternalParent } from "../lib/external-interactions";
import type { FeedPost } from "../lib/feed-types";
import { useExternalExclusions } from "../state/feed-source-store";
import { BlueskyUnavailable } from "./bluesky-unavailable";
import { BlueskyWarning } from "./bluesky-warning";

function ParentSkeleton() {
  const { theme } = useAppTheme();
  const pulse = useSkeletonPulse();
  const block = { backgroundColor: theme.dividerLine, opacity: pulse };
  return (
    <View
      accessibilityLabel="Loading original post"
      accessibilityState={{ busy: true }}
      style={styles.skeleton}
    >
      <Animated.View style={[styles.skeletonAvatar, block]} />
      <View style={styles.skeletonLines}>
        <Animated.View style={[styles.skeletonName, block]} />
        <Animated.View style={[styles.skeletonBody, block]} />
      </View>
    </View>
  );
}

export function ExternalResponseParent({
  post,
  renderParent,
}: {
  post: FeedPost;
  renderParent: (source: ExternalPost | null, post: FeedPost) => ReactNode;
}) {
  const { user } = useSessionContext();
  const router = useRouter();
  const uri = post.externalParent?.uri ?? "";
  const quotedBy = post.external?.quotedUri ? post.external.id : undefined;
  const viewer = user?.id ?? "guest";
  const excluded = useExternalExclusions(viewer);
  const hidden =
    excluded.has(`post:${uri}`) ||
    excluded.has(`author:${mastodonActorForPost(uri)}`);
  const query = useProtocolResource(
    `${uri.startsWith("https://") ? "mastodon-parent" : "external-parent"}:${viewer}:${uri}:${quotedBy ?? ""}`,
    (signal) => readExternalParent(uri, signal, quotedBy),
    !hidden
  );
  if (hidden) {
    return renderParent(null, post);
  }
  const source =
    query.data === undefined && uri.startsWith("at://")
      ? cachedExternalPost(uri, viewer)
      : query.data;

  if (source === undefined && query.loading) {
    return <ParentSkeleton />;
  }
  if (!source) {
    return (
      <View style={{ marginBottom: 12 }}>
        <BlueskyUnavailable
          source={uri.startsWith("https://") ? "mastodon" : "bluesky"}
          retrying={query.loading}
          onRetry={
            query.error
              ? () => {
                  void query.refetch();
                }
              : undefined
          }
          onOpen={() =>
            router.push({ params: { uri }, pathname: "/external-post" })
          }
        />
      </View>
    );
  }
  return (
    <BlueskyWarning key={uri} item={source}>
      {renderParent(source, post)}
    </BlueskyWarning>
  );
}

const styles = StyleSheet.create({
  // `flex gap-3 pb-3`.
  skeleton: {
    flexDirection: "row",
    gap: 12,
    paddingBottom: 12,
  },
  skeletonAvatar: { borderRadius: 12, height: 36, width: 36 },
  skeletonBody: { borderRadius: 6, height: 48, width: "100%" },
  skeletonLines: { flex: 1, gap: 8 },
  skeletonName: { borderRadius: 4, height: 16, width: 144 },
});
