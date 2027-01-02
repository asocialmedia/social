import { View } from "react-native";
import Animated, { useAnimatedStyle } from "react-native-reanimated";

import { useSkeletonPulse } from "@/components/feedback/use-skeleton-pulse";
import { useAppTheme } from "@/theme";

export function ConversationListSkeleton({
  rows = 7,
  label = "Loading conversations",
}: {
  rows?: number;
  label?: string;
} = {}) {
  const { theme } = useAppTheme();
  const pulse = useSkeletonPulse();
  const animatedStyle = useAnimatedStyle(() => ({ opacity: pulse.get() }));
  const block = { backgroundColor: theme.dividerLine };
  return (
    <Animated.View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      accessibilityState={{ busy: true }}
      pointerEvents="none"
      className="px-2"
      style={animatedStyle}
    >
      {Array.from({ length: rows }, (_, index) => (
        <View
          key={index}
          testID="conversation-skeleton-row"
          className="min-h-16 flex-row items-center gap-2.5 px-2.5 py-2"
        >
          <View className="size-10 shrink-0 rounded-2xl" style={block} />
          <View className="min-w-0 flex-1 gap-2">
            <View className="flex-row items-center justify-between gap-3">
              <View
                className={
                  index % 2 ? "h-3.5 w-1/2 rounded" : "h-3.5 w-2/5 rounded"
                }
                style={block}
              />
              <View className="h-2.5 w-10 rounded-full" style={block} />
            </View>
            <View className="flex-row items-center justify-between gap-3">
              <View
                className={
                  index % 2 ? "h-3 w-3/4 rounded" : "h-3 w-3/5 rounded"
                }
                style={block}
              />
              {index % 3 === 0 ? (
                <View className="size-4 rounded-full" style={block} />
              ) : null}
            </View>
          </View>
        </View>
      ))}
    </Animated.View>
  );
}

const threadGroups = [
  { mine: false, lengths: [75, 46] },
  { mine: true, lengths: [55] },
  { mine: false, lengths: [62] },
  { mine: true, lengths: [72, 39] },
  { mine: false, lengths: [52] },
] as const;

export function ThreadSkeleton({
  label = "Loading conversation",
}: { label?: string } = {}) {
  const { theme } = useAppTheme();
  const pulse = useSkeletonPulse();
  const animatedStyle = useAnimatedStyle(() => ({ opacity: pulse.get() }));
  const block = { backgroundColor: theme.dividerLine };
  return (
    <Animated.View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      accessibilityState={{ busy: true }}
      pointerEvents="none"
      className="min-h-0 flex-1 justify-end gap-3 overflow-hidden p-4"
      style={animatedStyle}
    >
      <View className="mb-1 h-5 w-20 self-center rounded-full" style={block} />
      {threadGroups.map(({ mine, lengths }, index) => (
        <View
          key={index}
          testID="message-skeleton-row"
          className="flex-row items-end gap-2"
        >
          {mine ? null : <View className="size-7 rounded-xl" style={block} />}
          <View className="flex-1 gap-1.5">
            {lengths.map((length, position) => (
              <View
                key={length}
                className={
                  mine
                    ? "self-end rounded-2xl rounded-br-md px-3 py-2.5"
                    : "self-start rounded-2xl rounded-bl-md px-3 py-2.5"
                }
                style={{
                  width: `${length}%`,
                  backgroundColor: mine
                    ? "rgba(255,149,0,0.14)"
                    : theme.dividerLine,
                }}
              >
                <View className="h-2.5 w-4/5 rounded-full" style={block} />
                {length > 65 ? (
                  <View
                    className="mt-2 h-2.5 w-1/2 rounded-full"
                    style={block}
                  />
                ) : null}
                {mine && position === lengths.length - 1 ? (
                  <View
                    className="mt-1 h-1.5 w-7 self-end rounded-full"
                    style={block}
                  />
                ) : null}
              </View>
            ))}
          </View>
        </View>
      ))}
    </Animated.View>
  );
}

export function MessageTilesSkeleton({
  label,
  compact = false,
}: {
  label: string;
  compact?: boolean;
}) {
  const { theme } = useAppTheme();
  const pulse = useSkeletonPulse();
  const animatedStyle = useAnimatedStyle(() => ({ opacity: pulse.get() }));
  return (
    <Animated.View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      accessibilityState={{ busy: true }}
      pointerEvents="none"
      className="flex-row flex-wrap gap-3 p-4"
      style={animatedStyle}
    >
      {Array.from({ length: compact ? 12 : 6 }, (_, index) => (
        <View
          key={index}
          testID="message-skeleton-tile"
          className={compact ? "size-8 rounded-lg" : "size-20 rounded-xl"}
          style={{ backgroundColor: theme.dividerLine }}
        />
      ))}
    </Animated.View>
  );
}
