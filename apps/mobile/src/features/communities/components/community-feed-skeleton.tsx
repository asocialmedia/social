import { View } from "react-native";
import Animated from "react-native-reanimated";

import { useSkeletonPulse } from "@/components/feedback/use-skeleton-pulse";
import { FeedSkeleton } from "@/features/feed/components/feed-skeleton";
import { useAppTheme } from "@/theme";

export function CommunityFeedSkeleton() {
  const { theme } = useAppTheme();
  const pulse = useSkeletonPulse();
  const block = { backgroundColor: theme.dividerLine };
  return (
    <View
      accessibilityLabel="Loading community"
      accessibilityRole="progressbar"
      accessibilityState={{ busy: true }}
      className="flex-1 overflow-hidden"
      pointerEvents="none"
    >
      <Animated.View style={{ opacity: pulse }}>
        <View style={block} className="h-[144px]" />
        <View className="-mt-[32px] gap-3 px-4 pb-3">
          <View className="flex-row items-end justify-between">
            <View
              className="size-[64px] rounded-xl border-2"
              style={[block, { borderColor: theme.containerBg }]}
            />
            <View className="h-10 w-32 rounded-full" style={block} />
          </View>
          <View className="h-5 w-1/2 rounded" style={block} />
          <View className="h-3 w-2/3 rounded" style={block} />
        </View>
        <View
          className="h-[48px] flex-row items-center gap-3 border-b px-4"
          style={{ borderColor: theme.cardBorder }}
        >
          <View className="h-8 w-20 rounded-xl" style={block} />
          <View className="h-8 w-16 rounded-xl" style={block} />
        </View>
      </Animated.View>
      <FeedSkeleton count={3} source="asm" />
    </View>
  );
}
