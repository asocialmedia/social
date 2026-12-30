import type { ComponentType } from "react";
import { useState } from "react";
import { Pressable, StyleSheet, Text } from "react-native";

import { Gradient3D } from "@/components/surface/gradient-3d";
import { pressedPill, themeText } from "@/components/surface/recipes";
import { useAppTheme } from "@/theme";

export function PostMenuRow({
  icon: Icon,
  label,
  onPress,
  pending = false,
}: {
  icon: ComponentType<{ color?: string; size?: number }>;
  label: string;
  onPress: () => void;
  pending?: boolean;
}) {
  const { isDark } = useAppTheme();
  const [hovered, setHovered] = useState(false);
  const highlight = pressedPill(isDark);
  return (
    <Pressable
      accessibilityRole="menuitem"
      accessibilityLabel={label}
      accessibilityState={{ busy: pending, disabled: pending }}
      disabled={pending}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      onPress={onPress}
      className="flex-row items-center gap-[12px] rounded-[8px] px-[8px]"
      style={{ height: "100%" }}
    >
      {({ pressed }) => {
        const active = hovered || pressed;
        const color = active ? highlight.color : themeText(isDark).foreground;
        return (
          <>
            {active ? (
              <Gradient3D
                colors={highlight.gradient}
                shadows={highlight.shadows}
                radius={8}
                style={StyleSheet.absoluteFill}
              />
            ) : null}
            <Icon size={16} color={color} />
            <Text
              style={{
                color,
                fontFamily: "SofiaProMed",
                fontSize: 14,
                lineHeight: 20,
              }}
            >
              {label}
            </Text>
          </>
        );
      }}
    </Pressable>
  );
}
