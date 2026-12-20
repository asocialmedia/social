import { Hash } from "lucide-react-native";
import { Pressable, Text, View, useWindowDimensions } from "react-native";

import { UserAvatar } from "@/components/avatar/user-avatar";
import { panel3d } from "@/components/surface/recipes";
import { useAppTheme } from "@/theme";

export function ShareTile({
  title,
  subtitle,
  avatarUrl,
  onSelect,
  disabled,
  channel = false,
}: {
  title: string;
  subtitle: string;
  avatarUrl: string | null;
  onSelect: () => void;
  disabled: boolean;
  channel?: boolean;
}) {
  const { theme, isDark } = useAppTheme();
  const panel = panel3d(isDark);
  const { width, fontScale } = useWindowDimensions();
  return (
    <Pressable
      accessibilityLabel={`${title} ${subtitle}`}
      accessibilityRole="button"
      disabled={disabled}
      onPress={onSelect}
      style={({ pressed }) => ({
        width: width / fontScale < 350 ? "48%" : "31%",
        borderRadius: 18,
        backgroundColor: panel.background,
        borderColor: panel.border,
        borderWidth: 1,
        boxShadow: panel.shadows,
        alignItems: "center",
        paddingHorizontal: 5,
        paddingVertical: 12,
        gap: 3,
        transform: [{ scale: pressed ? 0.96 : 1 }],
      })}
    >
      {channel ? (
        <View className="h-10 items-center justify-center">
          <Hash size={28} color={theme.inputText} />
        </View>
      ) : (
        <UserAvatar size={46} url={avatarUrl} seed={subtitle} />
      )}
      <Text
        style={{ color: theme.inputText }}
        numberOfLines={channel ? 2 : 1}
        className="mt-1 text-center text-sm font-semibold"
      >
        {title}
      </Text>
      {channel ? null : (
        <Text
          style={{ color: theme.dividerText }}
          numberOfLines={1}
          className="text-xs"
        >
          {subtitle}
        </Text>
      )}
    </Pressable>
  );
}
