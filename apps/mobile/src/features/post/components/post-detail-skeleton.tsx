import type { PostPreviewSource } from "@asm/ui/lib/post-preview-layout";
import { StyleSheet, View } from "react-native";
import Animated from "react-native-reanimated";

import { useSkeletonPulse } from "@/components/feedback/use-skeleton-pulse";
import { EddieThreadSkeleton } from "@/features/eddies/components/eddie-thread-skeleton";
import { FeedSkeletonCard } from "@/features/feed/components/feed-skeleton";
import { useAppTheme } from "@/theme";

export function PostDetailSkeleton({
  post,
}: { post?: PostPreviewSource | null } = {}) {
  const { theme } = useAppTheme();
  const pulse = useSkeletonPulse();
  const block = { backgroundColor: theme.dividerLine };
  return (
    <View style={styles.root}>
      <FeedSkeletonCard detail post={post} />
      <Animated.View style={[styles.more, { opacity: pulse }]}>
        <View style={[styles.heading, block]} />
        <View style={[styles.title, block]} />
      </Animated.View>
      <EddieThreadSkeleton />
    </View>
  );
}

const styles = StyleSheet.create({
  heading: { borderRadius: 6, height: 16, width: 144 },
  more: {
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "space-between",
    padding: 16,
  },
  root: { flex: 1 },
  title: { borderRadius: 6, height: 16, width: 64 },
});
