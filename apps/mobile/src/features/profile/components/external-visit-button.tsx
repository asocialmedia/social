import type { ReactNode } from "react";
import { Pressable, Text } from "react-native";

import { Gradient3D } from "@/components/surface/gradient-3d";

// `.btn-3d-bluesky` from packages/ui/styles/globals.css.
const BLUESKY_BUTTON = {
  colors: ["#159dff", "#0866df"] as [string, string],
  shadows:
    "inset 0 0 0 1px rgba(255, 255, 255, 0.28), inset 0 1.5px 2px rgba(255, 255, 255, 0.5), 0 0 0 1px #0758bf, 0 1px 1px rgba(255, 255, 255, 0.45), 0 4px 10px -3px rgba(0, 70, 180, 0.35)",
} as const;
const MASTODON_BUTTON = {
  colors: ["#6364ff", "#563acc"] as [string, string],
  shadows:
    "inset 0 0 0 1px rgba(255, 255, 255, 0.28), inset 0 1.5px 2px rgba(255, 255, 255, 0.5), 0 0 0 1px #4932b9, 0 1px 1px rgba(255, 255, 255, 0.45), 0 4px 10px -3px rgba(72, 50, 185, 0.35)",
} as const;

const VISIT_BUTTONS = {
  Bluesky: BLUESKY_BUTTON,
  Mastodon: MASTODON_BUTTON,
  Lemmy: {
    colors: ["#000000", "#000000"],
    shadows:
      "inset 0 0 0 1px rgba(255, 255, 255, 0.22), inset 0 1.5px 2px rgba(255, 255, 255, 0.25), 0 0 0 1px #000000, 0 1px 1px rgba(255, 255, 255, 0.18), 0 4px 10px -3px rgba(0, 0, 0, 0.35)",
  },
} as const;

export function ExternalVisitButton({
  icon,
  onPress,
  provider,
}: {
  icon: ReactNode;
  onPress: () => void;
  provider: keyof typeof VISIT_BUTTONS;
}) {
  const button = VISIT_BUTTONS[provider];
  const label = `Visit on ${provider}`;
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="link"
      hitSlop={6}
      onPress={onPress}
      className="rounded-full"
      style={({ pressed }) => ({
        transform: [{ translateY: pressed ? 1 : 0 }],
      })}
    >
      <Gradient3D
        colors={button.colors}
        shadows={button.shadows}
        style={{
          flexDirection: "row",
          gap: 5,
          minHeight: 34,
          paddingHorizontal: 12,
          paddingVertical: 6,
          ...(provider === "Lemmy" && {
            minHeight: 36,
            gap: 6,
            paddingVertical: 6,
          }),
        }}
      >
        {icon}
        <Text className="font-sofiaProSoftBold shrink text-[13px] text-white">
          {label}
        </Text>
      </Gradient3D>
    </Pressable>
  );
}
