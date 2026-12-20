import { Hash, MessageCircle } from "lucide-react-native";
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
  person = false,
  channel = false,
}: {
  title: string;
  subtitle: string;
  avatarUrl: string | null;
  onSelect: () => void;
  disabled: boolean;
  person?: boolean;
  channel?: boolean;
}) {
  const { theme, isDark } = useAppTheme();
  const panel = panel3d(isDark);
  const { width, fontScale } = useWindowDimensions();
  const tileWidth = width / fontScale < 350 ? "48%" : "31%";
  if (person) {
    return (
      <Pressable
        accessibilityLabel={`${title} ${subtitle}`}
        accessibilityHint="Choose this recipient and review before sending"
        accessibilityRole="button"
        disabled={disabled}
        onPress={onSelect}
        style={({ pressed }) => ({
          width: tileWidth,
          alignItems: "center",
          paddingVertical: 6,
          gap: 2,
          transform: [{ scale: pressed ? 0.95 : 1 }],
        })}
      >
        <View style={{ marginBottom: 6 }}>
          <UserAvatar size={62} url={avatarUrl} seed={subtitle} />
          <View
            pointerEvents="none"
            style={{
              position: "absolute",
              right: -4,
              bottom: -4,
              backgroundColor: panel.background,
              borderRadius: 12,
              boxShadow: panel.shadows,
              width: 24,
              height: 24,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <MessageCircle size={15} fill="#f57416" color="#f57416" />
          </View>
        </View>
        <Text
          numberOfLines={1}
          style={{
            color: theme.inputText,
            fontFamily: "SofiaProMed",
            fontSize: 14,
          }}
        >
          {title}
        </Text>
        <Text
          numberOfLines={1}
          style={{
            color: theme.dividerText,
            fontFamily: "SofiaProReg",
            fontSize: 12,
          }}
        >
          {subtitle}
        </Text>
      </Pressable>
    );
  }
  return (
    <Pressable
      accessibilityLabel={`${title} ${subtitle}`}
      accessibilityRole="button"
      disabled={disabled}
      onPress={onSelect}
      style={({ pressed }) => ({
        width: tileWidth,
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
