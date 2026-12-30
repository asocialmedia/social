import { Menu, X } from "lucide-react-native";
import { useContext } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { haptic } from "@/lib/interaction/haptics";
import {
  ICON_BUTTON_SHADOWS_DARK,
  ICON_BUTTON_SHADOWS_LIGHT,
  useAppTheme,
} from "@/theme";

import { Gradient3D } from "./gradient-3d";
import { navigationPill } from "./navigation-pill";
import { RightSidebarOpenContext } from "./sidebar-motion";

export function SidebarButton({
  accessibilityLabel,
  onPress,
  size = 36,
}: {
  accessibilityLabel: string;
  onPress: () => void;
  size?: number;
}) {
  const { isDark, theme } = useAppTheme();
  const open = useContext(RightSidebarOpenContext);
  const active = navigationPill(isDark);
  const iconShadows = isDark
    ? ICON_BUTTON_SHADOWS_DARK
    : ICON_BUTTON_SHADOWS_LIGHT;
  return (
    <Pressable
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="button"
      accessibilityState={{ expanded: open, selected: open }}
      hitSlop={Math.max(0, (48 - size) / 2)}
      onPress={() => {
        haptic("drawer");
        onPress();
      }}
    >
      {({ pressed }) => {
        const dimensions = { width: size, height: size };
        if (open) {
          return (
            <Gradient3D
              radius={12}
              colors={active.tint}
              shadows={active.shadows}
              style={[dimensions, pressed && styles.pressed]}
            >
              <X size={20} color={active.color} />
            </Gradient3D>
          );
        }
        return (
          <View
            style={[
              styles.iconButton,
              dimensions,
              { backgroundColor: theme.passkeyBg, boxShadow: iconShadows },
              pressed && styles.pressed,
            ]}
          >
            <Menu size={20} color={theme.passkeyIcon} />
          </View>
        );
      }}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  iconButton: {
    alignItems: "center",
    borderRadius: 9999,
    justifyContent: "center",
  },
  pressed: { opacity: 0.88, transform: [{ translateY: 1 }] },
});
