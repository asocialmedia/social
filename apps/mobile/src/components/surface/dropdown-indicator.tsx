import { ChevronDown } from "lucide-react-native";
import { View } from "react-native";

import { iconButton } from "./recipes";

export function DropdownIndicator({
  isDark,
  expanded = false,
}: {
  isDark: boolean;
  expanded?: boolean;
}) {
  const icon = iconButton(isDark);
  return (
    <View
      accessible={false}
      pointerEvents="none"
      style={{
        width: 28,
        height: 28,
        borderRadius: 14,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: icon.background,
        boxShadow: icon.shadows,
      }}
    >
      <ChevronDown
        size={16}
        strokeWidth={2.25}
        color={icon.color}
        style={{ transform: [{ rotate: expanded ? "180deg" : "0deg" }] }}
      />
    </View>
  );
}
