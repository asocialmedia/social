import { Hash, Check } from "lucide-react-native";
import { Pressable, Text, View, useWindowDimensions } from "react-native";
import Animated, { ZoomIn, ReduceMotion } from "react-native-reanimated";

import { UserAvatar } from "@/components/avatar/user-avatar";
import { panel3d } from "@/components/surface/recipes";
import { useAppTheme } from "@/theme";

export function ShareTile({
  title,
  subtitle,
  avatarUrl,
  onSelect,
  disabled,
  selected,
  delivered,
  channel = false,
}: {
  title: string;
  subtitle: string;
  avatarUrl: string | null;
  onSelect: () => void;
  disabled: boolean;
  selected?: boolean;
  delivered?: boolean;
  channel?: boolean;
}) {
  const { theme, isDark } = useAppTheme();
  const panel = panel3d(isDark);
  const { width, fontScale } = useWindowDimensions();
  const tileWidth = width / fontScale < 350 ? "48%" : "31%";

  return (
    <Pressable
      accessibilityLabel={`${title} ${subtitle}`}
      accessibilityRole="button"
      accessibilityState={{ selected, disabled }}
      disabled={disabled}
      onPress={onSelect}
      style={({ pressed }) => ({
        width: tileWidth,
        borderRadius: 18,
        backgroundColor: panel.background,
        borderColor: selected ? "#ff8411" : panel.border,
        opacity: delivered ? 0.6 : 1,
        borderWidth: 1,
        boxShadow: panel.shadows,
        alignItems: "center",
        paddingHorizontal: 5,
        paddingVertical: 12,
        gap: 3,
        transform: [{ scale: pressed ? 0.96 : 1 }],
      })}
    >
      {selected || delivered ? (
        <Animated.View
          entering={ZoomIn.duration(160).reduceMotion(ReduceMotion.System)}
          style={{
            position: "absolute",
            right: 4,
            top: 4,
            zIndex: 1,
            backgroundColor: delivered ? "#188053" : "#ed6900",
            borderRadius: 12,
            padding: 4,
          }}
        >
          <Check size={14} strokeWidth={3} color="white" />
        </Animated.View>
      ) : null}
      {channel ? (
        <View className="h-10 items-center justify-center">
          <Hash size={28} color={theme.inputText} />
        </View>
      ) : (
        <UserAvatar size={48} url={avatarUrl} seed={subtitle} />
      )}
      <Text
        style={{
          color: theme.inputText,
          fontFamily: "SofiaProBold",
          fontSize: 13,
          marginTop: 4,
          textAlign: "center",
        }}
        numberOfLines={channel ? 2 : 1}
      >
        {title}
      </Text>
      {channel ? null : (
        <Text
          style={{
            color: theme.dividerText,
            fontFamily: "SofiaProReg",
            fontSize: 12,
          }}
          numberOfLines={1}
          className="text-xs"
        >
          {subtitle}
        </Text>
      )}
    </Pressable>
  );
}
