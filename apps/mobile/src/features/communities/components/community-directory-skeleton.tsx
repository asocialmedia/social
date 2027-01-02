import type { ReactNode } from "react";
import { View } from "react-native";
import Animated, { useAnimatedStyle } from "react-native-reanimated";

import { useSkeletonPulse } from "@/components/feedback/use-skeleton-pulse";
import { useAppTheme } from "@/theme";

import { COMMUNITY_PAGE_GUTTER } from "../lib/community-discovery";

function Placeholder({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  const pulse = useSkeletonPulse();
  const opacity = useAnimatedStyle(() => ({ opacity: pulse.get() }));
  return (
    <Animated.View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      accessibilityState={{ busy: true }}
      pointerEvents="none"
      style={opacity}
    >
      {children}
    </Animated.View>
  );
}

export function CommunityCountSkeleton() {
  const { theme } = useAppTheme();
  return (
    <Placeholder label="Updating community count">
      <View className="h-4 justify-center">
        <View
          className="h-3 w-20 rounded-full"
          style={{ backgroundColor: theme.dividerLine }}
        />
      </View>
    </Placeholder>
  );
}

export function CommunityDirectorySkeleton({ count = 2 }: { count?: 1 | 2 }) {
  const { theme } = useAppTheme();
  const block = { backgroundColor: theme.dividerLine };
  return (
    <Placeholder label="Loading communities">
      <View
        style={{ paddingHorizontal: COMMUNITY_PAGE_GUTTER }}
        className="gap-4 pb-4"
      >
        {Array.from({ length: count }, (_, index) => (
          <View
            key={index}
            className="overflow-hidden rounded-2xl border"
            style={{
              borderColor: theme.cardBorder,
              backgroundColor: theme.backgroundAlt,
            }}
          >
            <View className="h-28" style={block} />
            <View className="-mt-8 gap-3 px-4 pb-4">
              <View
                className="size-14 rounded-2xl border-2"
                style={[block, { borderColor: theme.backgroundAlt }]}
              />
              <View className="flex-row items-center justify-between">
                <View
                  className={index ? "h-4 w-2/5 rounded" : "h-4 w-3/5 rounded"}
                  style={block}
                />
                <View className="size-6 rounded-full" style={block} />
              </View>
              <View className="gap-2">
                <View className="h-3 w-full rounded" style={block} />
                <View className="h-3 w-2/3 rounded" style={block} />
              </View>
              <View
                className="flex-row items-center justify-between border-t pt-3"
                style={{ borderTopColor: theme.cardBorder }}
              >
                <View className="h-3 w-1/3 rounded" style={block} />
                <View className="h-3 w-1/4 rounded" style={block} />
              </View>
            </View>
          </View>
        ))}
      </View>
    </Placeholder>
  );
}

export function JoinRequestsSkeleton({ count = 3 }: { count?: 1 | 3 }) {
  const { theme } = useAppTheme();
  const block = { backgroundColor: theme.dividerLine };
  return (
    <Placeholder label="Loading join requests">
      {Array.from({ length: count }, (_, index) => (
        <View key={index} className="flex-row items-center gap-3 py-3">
          <View className="size-10 rounded-full" style={block} />
          <View className="flex-1 gap-2">
            <View className="h-3 w-3/4 rounded" style={block} />
            <View className="h-2.5 w-1/2 rounded" style={block} />
          </View>
          <View className="h-9 w-16 rounded-full" style={block} />
          <View className="h-9 w-16 rounded-full" style={block} />
        </View>
      ))}
    </Placeholder>
  );
}
