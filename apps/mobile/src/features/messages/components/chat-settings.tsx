import { ChevronDown, ChevronRight } from "lucide-react-native";
import type { LucideIcon } from "lucide-react-native";
import type { ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { Gradient3D } from "@/components/surface/gradient-3d";
import { themeText } from "@/components/surface/recipes";
import { surface3d } from "@/features/messages/lib/message-recipes";
import { segmentKey } from "@/features/search/components/spotlight-recipes";
import {
  SettingsCard,
  SwitchTrack,
} from "@/features/settings/components/settings-ui";
import { useAppTheme } from "@/theme";

export function ChatSettingsGroup({
  title,
  children,
}: {
  title?: string;
  children: ReactNode;
}) {
  const { theme } = useAppTheme();
  return (
    <View className="gap-2">
      {title && (
        <Text
          accessibilityRole="header"
          style={{
            fontFamily: "SofiaProMed",
            fontSize: 13,
            color: theme.dividerText,
            paddingLeft: 4,
          }}
        >
          {title}
        </Text>
      )}
      <SettingsCard padded={false} style={{ padding: 5, gap: 2 }}>
        {children}
      </SettingsCard>
    </View>
  );
}

export function ChatSetting({
  icon: Icon,
  label,
  value,
  disabled = false,
  checked,
  expanded,
  destructive = false,
  onPress,
}: {
  icon: LucideIcon;
  label: string;
  value?: string;
  disabled?: boolean;
  checked?: boolean;
  expanded?: boolean;
  destructive?: boolean;
  onPress: () => void;
}) {
  const { theme, isDark } = useAppTheme();
  const accent = destructive ? themeText(isDark).destructive : "#f66b15";
  const Arrow = expanded === undefined ? ChevronRight : ChevronDown;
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
        disabled && styles.disabled,
        pressed && { backgroundColor: theme.dividerLine },
      ]}
    >
      <View
        className="size-8 items-center justify-center rounded-xl"
        style={{
          backgroundColor: destructive
            ? "rgba(239,68,68,0.11)"
            : "rgba(246,107,21,0.11)",
        }}
      >
        <Icon size={17} color={accent} />
      </View>
      <Text
        style={{
          flex: 1,
          fontFamily: "SofiaProMed",
          fontSize: 14,
          color: destructive ? accent : theme.inputText,
        }}
      >
        {label}
      </Text>
      {value && (
        <Text
          numberOfLines={1}
          style={{
            maxWidth: "32%",
            fontFamily: "SofiaProReg",
            fontSize: 13,
            color: theme.dividerText,
          }}
        >
          {value}
        </Text>
      )}
      {checked === undefined ? (
        <Arrow
          size={16}
          color={theme.dividerText}
          style={{ transform: [{ rotate: expanded ? "180deg" : "0deg" }] }}
        />
      ) : (
        <SwitchTrack value={checked} disabled={disabled} />
      )}
    </Pressable>
  );
}

export function ChatTabs<T extends string>({
  options,
  value,
  onChange,
}: {
  options: readonly { key: T; label: string }[];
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
            accessibilityState={{ selected }}
            accessibilityLabel={option.label}
            onPress={() => onChange(option.key)}
            className="min-h-10 flex-1 items-center justify-center rounded-xl py-2"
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
                fontSize: 13,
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
    borderRadius: 12,
    gap: 10,
  },
  disabled: { opacity: 0.5 },
});
