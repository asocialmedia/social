// Web's `.icon-btn-3d` round button (optionally `.icon-btn-3d-danger`):
// the recessed resting chip, and the hover recipe shown while pressed. The
// pressed layer is a freshly mounted Gradient3D (a shadow added to an
// existing view draws square on Android).
import type { ComponentType } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { haptic } from "@/lib/interaction/haptics";
import { useAppTheme } from "@/theme";

import { Gradient3D } from "./gradient-3d";
import {
  iconButton,
  insetIconButton,
  pressedDanger,
  pressedPill,
} from "./recipes";

export function IconButton3D({
  accessibilityLabel,
  expanded,
  danger = false,
  disabled = false,
  icon: Icon,
  iconSize = 16,
  inset = false,
  onPress,
  size = 32,
}: {
  accessibilityLabel: string;
  expanded?: boolean;
  danger?: boolean;
  disabled?: boolean;
  icon: ComponentType<{ color?: string; size?: number }>;
  iconSize?: number;
  inset?: boolean;
  onPress: () => void;
  size?: number;
}) {
  const { isDark } = useAppTheme();
  const resting = inset ? insetIconButton(isDark) : iconButton(isDark);
  const pressedTone = danger ? pressedDanger(isDark) : pressedPill(isDark);
  return (
    <Pressable
      disabled={disabled}
      accessibilityState={{ disabled, expanded }}
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="button"
      hitSlop={Math.max(0, (48 - size) / 2)}
      style={disabled ? styles.disabled : undefined}
      onPress={() => {
        haptic();
        onPress();
      }}
    >
      {({ pressed }) => (
        <View
          // Keep the SVG parent stable when the press transform appears during navigation.
          collapsable={false}
          style={[
            styles.base,
            {
              backgroundColor: resting.background,
              boxShadow: resting.shadows,
              height: size,
              width: size,
            },
            pressed && styles.pressed,
          ]}
        >
          {pressed && !inset ? (
            <Gradient3D
              colors={pressedTone.gradient}
              shadows={pressedTone.shadows}
              style={StyleSheet.absoluteFill}
            />
          ) : null}
          <Icon
            color={
              (pressed && !inset) || danger ? pressedTone.color : resting.color
            }
            size={iconSize}
          />
        </View>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    alignItems: "center",
    borderRadius: 9999,
    justifyContent: "center",
  },
  disabled: { opacity: 0.5 },
  pressed: {
    transform: [{ translateY: 1 }],
  },
});
