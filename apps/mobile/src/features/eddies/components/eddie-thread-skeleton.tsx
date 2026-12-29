import { View } from "react-native";
import Animated, { useAnimatedStyle } from "react-native-reanimated";

import { useSkeletonPulse } from "@/components/feedback/use-skeleton-pulse";
import { useAppTheme } from "@/theme";

import {
  COMMENT_AVATAR_SIZE,
  COMMENT_INSET,
  COMMENT_TOP,
  REPLY_INDENT,
} from "../lib/eddie-rail";

export function EddieThreadSkeleton({ more = false }: { more?: boolean }) {
  const { theme } = useAppTheme();
  const pulse = useSkeletonPulse();
  const opacity = useAnimatedStyle(() => ({ opacity: pulse.get() }));
  const block = { backgroundColor: theme.dividerLine };
  return (
    <Animated.View
      accessible
      accessibilityLabel={more ? "Loading more eddies" : "Loading eddies"}
      accessibilityRole="progressbar"
      accessibilityState={{ busy: true }}
      pointerEvents="none"
      style={opacity}
    >
      {Array.from({ length: more ? 1 : 3 }, (_, index) => (
        <View
          key={index}
          testID="eddie-skeleton-row"
          className="flex-row gap-2.5"
          style={{
            marginLeft: index === 1 ? REPLY_INDENT : 0,
            paddingHorizontal: COMMENT_INSET,
            paddingVertical: COMMENT_TOP,
          }}
        >
          <View
            className="rounded-xl"
            style={[
              block,
              { height: COMMENT_AVATAR_SIZE, width: COMMENT_AVATAR_SIZE },
            ]}
          />
          <View className="flex-1 gap-2">
            <View className="flex-row items-center gap-2">
              <View className="h-3 w-1/3 rounded" style={block} />
              <View className="h-2.5 w-1/4 rounded" style={block} />
            </View>
            <View className="h-3 w-11/12 rounded" style={block} />
            {index === 0 && !more ? (
              <View className="h-3 w-3/5 rounded" style={block} />
            ) : null}
            <View className="flex-row gap-3 pt-1">
              <View className="h-4 w-9 rounded-full" style={block} />
              <View className="h-4 w-12 rounded-full" style={block} />
            </View>
          </View>
        </View>
      ))}
    </Animated.View>
  );
}
