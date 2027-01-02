import { View } from "react-native";
import Animated, { useAnimatedStyle } from "react-native-reanimated";

import { useAppTheme } from "@/theme";

import { useSkeletonPulse } from "./use-skeleton-pulse";

const sections = {
  worldStats: {
    label: "Loading World statistics",
    rows: 3,
    mark: "size-7 rounded-lg",
  },
  worldSources: {
    label: "Loading news sources",
    rows: 4,
    mark: "size-8 rounded-xl",
  },
  worldStories: {
    label: "Loading popular stories",
    rows: 4,
    mark: "size-6 rounded-lg",
  },
  members: {
    label: "Loading community members",
    rows: 4,
    mark: "size-8 rounded-xl",
  },
  channels: { label: "Loading channels", rows: 3, mark: "size-6 rounded-lg" },
  profile: { label: "Loading profile", rows: 1, mark: "size-10 rounded-xl" },
  topics: {
    label: "Loading trending topics",
    rows: 3,
    mark: "size-8 rounded-full",
  },
  leaders: { label: "Loading top aura", rows: 3, mark: "size-8 rounded-xl" },
  suggestions: {
    label: "Loading suggestions",
    rows: 3,
    mark: "size-9 rounded-xl",
  },
  recents: {
    label: "Loading recent posts",
    rows: 2,
    mark: "size-12 rounded-lg",
  },
};

export function SidebarSkeleton({
  section,
}: {
  section: keyof typeof sections;
}) {
  const { theme } = useAppTheme();
  const pulse = useSkeletonPulse();
  const opacity = useAnimatedStyle(() => ({ opacity: pulse.get() }));
  const { label, rows, mark } = sections[section];
  const block = { backgroundColor: theme.dividerLine };
  const suggestion = section === "suggestions";
  return (
    <Animated.View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      accessibilityState={{ busy: true }}
      pointerEvents="none"
      style={opacity}
    >
      {Array.from({ length: rows }, (_, index) => (
        <View
          key={index}
          className={suggestion ? "gap-2 px-1 py-2.5" : "px-2 py-2"}
        >
          <View className="flex-row items-center gap-2.5">
            <View className={mark} style={block} />
            <View className="flex-1 gap-2">
              <View
                className={
                  index % 2 ? "h-3 w-2/5 rounded" : "h-3 w-3/5 rounded"
                }
                style={block}
              />
              <View
                className={
                  index % 2 ? "h-2.5 w-3/5 rounded" : "h-2.5 w-4/5 rounded"
                }
                style={block}
              />
              {section === "recents" ? (
                <View className="h-2 w-1/2 rounded" style={block} />
              ) : null}
            </View>
            {suggestion ? (
              <View className="h-7 w-16 rounded-full" style={block} />
            ) : null}
          </View>
          {suggestion ? (
            <View className="h-2.5 w-4/5 rounded" style={block} />
          ) : null}
        </View>
      ))}
      {section === "profile" ? (
        <View className="mx-2 flex-row gap-2 py-2">
          {[0, 1, 2].map((index) => (
            <View key={index} className="flex-1 items-center gap-2">
              <View className="h-3 w-1/3 rounded" style={block} />
              <View className="h-2.5 w-2/3 rounded" style={block} />
            </View>
          ))}
        </View>
      ) : null}
    </Animated.View>
  );
}
