import { Pressable, Text } from "react-native";

import { Gradient3D } from "@/components/surface/gradient-3d";
import { navigationPill } from "@/components/surface/navigation-pill";
import { btnSurface } from "@/components/surface/recipes";
import { useAppTheme } from "@/theme";

export function ReactionChip({
  emoji,
  count,
  selected,
  disabled,
  onPress,
}: {
  emoji: string;
  count: number;
  selected: boolean;
  disabled: boolean;
  onPress: () => void;
}) {
  const { isDark } = useAppTheme();
  const accent = navigationPill(isDark);
  const neutral = btnSurface(isDark).resting;
  return (
    <Pressable
      accessibilityLabel={`${emoji}, ${count} ${count === 1 ? "reaction" : "reactions"}`}
      accessibilityRole="button"
      accessibilityState={{ selected, disabled }}
      disabled={disabled}
      hitSlop={3}
      onPress={onPress}
      className="active:scale-95"
    >
      <Gradient3D
        colors={selected ? accent.tint : neutral.colors}
        shadows={selected ? accent.shadows : neutral.shadows}
        style={{
          flexDirection: "row",
          gap: 4,
          minHeight: 30,
          minWidth: 36,
          paddingHorizontal: 9,
        }}
      >
        <Text
          style={{ fontSize: 16, lineHeight: 22, includeFontPadding: false }}
        >
          {emoji}
        </Text>
        <Text
          className="font-sofiaProSoftBold text-xs tabular-nums"
          style={{ color: selected ? accent.color : neutral.text }}
        >
          {count}
        </Text>
      </Gradient3D>
    </Pressable>
  );
}
