import { ChevronRight } from "lucide-react-native";
import type { LucideIcon } from "lucide-react-native";
import type { ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { Gradient3D } from "@/components/surface/gradient-3d";
import { themeText } from "@/components/surface/recipes";
import { chip3d, surface3d } from "@/features/messages/lib/message-recipes";
import { segmentKey } from "@/features/search/components/spotlight-recipes";
import {
  SettingsCard,
  SwitchTrack,
} from "@/features/settings/components/settings-ui";
import { useAppTheme } from "@/theme";

export function ChatSettingsGroup({ children }: { children: ReactNode }) {
  return (
    <SettingsCard padded={false} style={{ overflow: "hidden", gap: 0 }}>
      {children}
    </SettingsCard>
  );
}

export function ChatSetting({
  icon: Icon,
  label,
  subtitle,
  value,
  swatch,
  disabled = false,
  checked,
  expanded,
  destructive = false,
  onPress,
  first = false,
  arrow = true,
}: {
  icon: LucideIcon;
  label: string;
  subtitle?: string;
  value?: string;
  swatch?: ReactNode;
  disabled?: boolean;
  checked?: boolean;
  expanded?: boolean;
  destructive?: boolean;
  onPress: () => void;
  first?: boolean;
  arrow?: boolean;
}) {
  const { theme, isDark } = useAppTheme();
  const chip = chip3d(isDark);
  const color = destructive ? themeText(isDark).destructive : theme.inputText;
  return (
    <Pressable
      accessibilityRole={checked === undefined ? "button" : "switch"}
      accessibilityLabel={label}
      accessibilityValue={value ? { text: value } : undefined}
      accessibilityState={{ checked, expanded, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.row,
        {
          borderTopWidth: first ? 0 : StyleSheet.hairlineWidth,
          borderTopColor: theme.dividerLine,
        },
        disabled && styles.disabled,
        pressed && { backgroundColor: theme.dividerLine },
      ]}
    >
      <View
        className="size-8 items-center justify-center rounded-lg border"
        style={{
          backgroundColor: chip.background,
          borderColor: chip.border,
          boxShadow: chip.shadows,
        }}
      >
        <Icon size={16} color={color} />
      </View>
      <View className="min-w-0 flex-1">
        <Text style={{ fontFamily: "SofiaProMed", fontSize: 14, color }}>
          {label}
        </Text>
        {subtitle && (
          <Text
            numberOfLines={1}
            style={{
              fontFamily: "SofiaProReg",
              fontSize: 12,
              color: theme.dividerText,
            }}
          >
            {subtitle}
          </Text>
        )}
      </View>
      {swatch}
      {value && (
        <Text
          numberOfLines={1}
          style={{
            fontFamily: "SofiaProReg",
            fontSize: 12,
            color: theme.dividerText,
            maxWidth: "26%",
          }}
        >
          {value}
        </Text>
      )}
      {checked !== undefined && (
        <SwitchTrack value={checked} disabled={disabled} />
      )}
      {checked === undefined && arrow && (
        <ChevronRight
          size={16}
          color={theme.dividerText}
          style={{ transform: [{ rotate: expanded ? "90deg" : "0deg" }] }}
        />
      )}
    </Pressable>
  );
}

export function ChatTabs<T extends string>({
  options,
  compact = false,
  value,
  onChange,
}: {
  compact?: boolean;
  options: readonly { key: T; label: string; disabled?: boolean }[];
  value: T;
  onChange: (key: T) => void;
}) {
  const { theme, isDark } = useAppTheme();
  const track = surface3d(isDark);
  const keyStyle = segmentKey(isDark, "neutral");
  return (
    <View
      accessibilityRole="tablist"
      className="flex-row gap-1 rounded-2xl border p-1"
      style={{
        backgroundColor: track.background,
        borderColor: track.border,
        boxShadow: track.shadows,
      }}
    >
      {options.map((option) => {
        const selected = option.key === value;
        return (
          <Pressable
            key={option.key}
            accessibilityRole="tab"
            disabled={option.disabled}
            accessibilityState={{ selected, disabled: option.disabled }}
            accessibilityLabel={option.label}
            onPress={() => onChange(option.key)}
            className="flex-1 items-center justify-center rounded-xl py-2"
            style={{
              minHeight: compact ? 40 : 44,
              opacity: option.disabled ? 0.5 : 1,
            }}
          >
            {selected && (
              <Gradient3D
                colors={keyStyle.colors}
                shadows={keyStyle.shadows}
                radius={12}
                style={StyleSheet.absoluteFill}
              />
            )}
            <Text
              style={{
                fontFamily: selected ? "SofiaProBold" : "SofiaProMed",
                fontSize: compact ? 12 : 14,
                color: selected ? keyStyle.text : theme.dividerText,
              }}
            >
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}
const styles = StyleSheet.create({
  row: {
    minHeight: 48,
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 9,
    paddingVertical: 7,
    gap: 12,
  },
  disabled: { opacity: 0.5 },
});
