import type { ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { Gradient3D } from "@/components/surface/gradient-3d";
import { navigationPill } from "@/components/surface/navigation-pill";
import {
  ORANGE_GRADIENT,
  orangeSurfaceShadows,
  pressedPill,
} from "@/components/surface/recipes";
import { useAppTheme } from "@/theme";

export function CommunityControl({
  children,
  selected,
  kind = "row",
  label,
  onPress,
  link = false,
}: {
  children: ReactNode;
  selected?: boolean;
  kind?: "row" | "choice" | "reaction";
  label?: string;
  onPress: () => void;
  link?: boolean;
}) {
  const { isDark } = useAppTheme();
  const down = pressedPill(isDark);
  const radius = kind === "reaction" ? 22 : 12;
  const raised = isDark
    ? {
        colors: ["#3a3a3a", "#2a2a2a"] as const,
        shadows:
          "inset 0 0 0 1px rgba(255,255,255,0.08), inset 0 1.5px 2px rgba(255,255,255,0.14), inset 0 -1px 2px rgba(0,0,0,0.3), 0 0 0 1px rgba(255,255,255,0.12), 0 1px 2px rgba(0,0,0,0.4)",
      }
    : {
        colors: ["#ffffff", "#eff0f2"] as const,
        shadows:
          "inset 0 0 0 1px rgba(255,255,255,0.7), inset 0 1.5px 2px rgba(255,255,255,0.9), inset 0 -1px 2px rgba(0,0,0,0.04), 0 0 0 1px rgba(0,0,0,0.14), 0 1px 2px rgba(0,0,0,0.08)",
      };
  const pill = navigationPill(isDark);
  let active: {
    colors: readonly [string, string, ...string[]];
    shadows: string;
  } = raised;
  if (kind === "row") {
    active = { colors: pill.tint, shadows: pill.shadows };
  } else if (selected) {
    active = { colors: ORANGE_GRADIENT, shadows: orangeSurfaceShadows(isDark) };
  }
  return (
    <Pressable
      accessibilityRole={link ? "link" : "button"}
      accessibilityLabel={label}
      accessibilityState={{ selected }}
      onPress={onPress}
      hitSlop={kind === "reaction" ? 0 : 3}
      style={styles[kind]}
    >
      {({ pressed }) => (
        <>
          {pressed || selected || kind !== "row" ? (
            <Gradient3D
              radius={radius}
              colors={pressed ? down.gradient : active.colors}
              shadows={pressed ? down.shadows : active.shadows}
              style={StyleSheet.absoluteFill}
            />
          ) : null}
          <View collapsable={false} pointerEvents="none" style={styles.content}>
            {children}
          </View>
        </>
      )}
    </Pressable>
  );
}
const styles = StyleSheet.create({
  content: { flexDirection: "row", alignItems: "center", gap: 10, minWidth: 0 },
  row: {
    minHeight: 36,
    justifyContent: "center",
    paddingHorizontal: 10,
    paddingVertical: 6,
    marginVertical: 1,
  },
  choice: { minHeight: 34, paddingHorizontal: 12, justifyContent: "center" },
  reaction: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
  },
});
