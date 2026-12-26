import { Pressable, Text, View } from "react-native";

import { Checkbox3D, Radio3D } from "@/components/surface/radio-3d";
import { SURFACE_SHADOWS, SURFACE_SHADOWS_DARK, useAppTheme } from "@/theme";

export function SettingsChoice({
  checked,
  disabled,
  label,
  description,
  onPress,
  selectionRole = "radio",
}: {
  checked: boolean;
  disabled?: boolean;
  label: string;
  description?: string;
  onPress: () => void;
  selectionRole?: "checkbox" | "radio";
}) {
  const { isDark, theme } = useAppTheme();
  return (
    <Pressable
      accessibilityRole={selectionRole}
      accessibilityLabel={label}
      accessibilityHint={description}
      accessibilityState={{ checked, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => {
        let backgroundColor = theme.cardBg;
        if (checked) {
          backgroundColor = isDark
            ? "rgba(255, 149, 0, 0.12)"
            : "rgba(255, 149, 0, 0.08)";
        } else if (pressed && !disabled) {
          backgroundColor = isDark ? "#2d2d2d" : "#f0f2f6";
        }
        return {
          backgroundColor,
          borderColor: checked ? "#e65500" : theme.cardBorder,
          borderRadius: 14,
          borderWidth: 1,
          boxShadow: isDark ? SURFACE_SHADOWS_DARK : SURFACE_SHADOWS,
          flexDirection: "row",
          gap: 12,
          opacity: disabled ? 0.6 : 1,
          padding: 16,
          transform: pressed && !disabled ? [{ translateY: 1 }] : [],
        };
      }}
    >
      {selectionRole === "checkbox" ? (
        <Checkbox3D checked={checked} />
      ) : (
        <Radio3D checked={checked} />
      )}
      <View style={{ flex: 1, gap: 4 }}>
        <Text
          style={{
            color: theme.inputText,
            fontFamily: "SofiaProMed",
            fontSize: 14,
          }}
        >
          {label}
        </Text>
        {description ? (
          <Text
            style={{
              color: theme.dividerText,
              fontFamily: "SofiaProReg",
              fontSize: 13,
              lineHeight: 18,
            }}
          >
            {description}
          </Text>
        ) : null}
      </View>
    </Pressable>
  );
}
