import type { LucideIcon } from "lucide-react-native";
import { Pressable, StyleSheet, View } from "react-native";

import { Gradient3D } from "@/components/surface/gradient-3d";
import {
  iconButton,
  ORANGE_GRADIENT,
  ORANGE_PRESSED_GRADIENT,
  orangeSurfaceShadows,
} from "@/components/surface/recipes";
import { useAppTheme } from "@/theme";

export function ComposerToolButton({
  active,
  disabled,
  icon: Icon,
  label,
  onPress,
  raised = false,
}: {
  active: boolean;
  disabled: boolean;
  icon: LucideIcon;
  label: string;
  onPress: () => void;
  raised?: boolean;
}) {
  const { theme, isDark } = useAppTheme();
  const idle = iconButton(isDark);
  const size = raised ? 44 : 40;
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{ expanded: active, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={{ width: size, height: size, opacity: disabled ? 0.4 : 1 }}
    >
      {({ pressed }) => (
        <View
          collapsable={false}
          className="flex-1 items-center justify-center rounded-full"
          style={[
            !raised && { margin: 3 },
            raised &&
              !active && {
                backgroundColor: idle.background,
                boxShadow: idle.shadows,
              },
            pressed && { transform: [{ scale: 0.92 }] },
          ]}
        >
          {active ? (
            <Gradient3D
              colors={pressed ? ORANGE_PRESSED_GRADIENT : ORANGE_GRADIENT}
              shadows={orangeSurfaceShadows(isDark)}
              radius={size / 2}
              style={StyleSheet.absoluteFill}
            />
          ) : null}
          <Icon
            size={20}
            color={active ? "#fff" : theme.dividerText}
            strokeWidth={active ? 2.5 : 2}
          />
        </View>
      )}
    </Pressable>
  );
}
