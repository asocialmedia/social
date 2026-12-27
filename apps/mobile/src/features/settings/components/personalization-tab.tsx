import { Monitor, Moon, Palette, Sun } from "lucide-react-native";
import type { RefObject } from "react";
import type { ScrollViewInstance } from "react-native";
import { Pressable, ScrollView, Text, View } from "react-native";

import { Gradient3D } from "@/components/surface/gradient-3d";
import { Radio3D } from "@/components/surface/radio-3d";
import { haptic } from "@/lib/interaction/haptics";
import { SHOWS_SCROLL_INDICATOR } from "@/lib/layout/scroll-indicator";
import { SURFACE_SHADOWS, SURFACE_SHADOWS_DARK, useAppTheme } from "@/theme";
import { useThemePreference } from "@/theme/theme-preference-native";

import { SectionAnchor } from "../lib/settings-scroll";
import { OfflineCard } from "./offline-card";
import { SettingsFooterArt } from "./settings-footer-art";
import {
  SettingsCard,
  SettingsCardHeading,
  SettingsSectionHeader,
} from "./settings-ui";

const OPTIONS = [
  {
    colors: ["#f59e0b", "#d97706"] as const,
    icon: Sun,
    label: "Light",
    shadows:
      "inset 0 0 0 1px rgba(255,255,255,0.3), inset 0 1.5px 2px rgba(255,255,255,0.55), 0 0 0 1px rgba(146,64,14,0.55), 0 2px 5px rgba(217,119,6,0.28)",
    value: "light",
  },
  {
    colors: ["#3b82f6", "#1d4ed8"] as const,
    icon: Moon,
    label: "Dark",
    shadows:
      "inset 0 0 0 1px rgba(255,255,255,0.3), inset 0 1.5px 2px rgba(255,255,255,0.55), 0 0 0 1px rgba(30,58,138,0.55), 0 2px 5px rgba(29,78,216,0.28)",
    value: "dark",
  },
  {
    colors: ["#10b981", "#047857"] as const,
    icon: Monitor,
    label: "System",
    shadows:
      "inset 0 0 0 1px rgba(255,255,255,0.3), inset 0 1.5px 2px rgba(255,255,255,0.52), 0 0 0 1px rgba(6,78,59,0.55), 0 2px 5px rgba(4,120,87,0.28)",
    value: "system",
  },
] as const;

export function PersonalizationTab({
  scrollRef,
}: {
  scrollRef: RefObject<ScrollViewInstance | null>;
}) {
  const { isDark, theme } = useAppTheme();
  const preference = useThemePreference((state) => state.preference);
  const setPreference = useThemePreference((state) => state.setPreference);
  return (
    <ScrollView
      showsHorizontalScrollIndicator={false}
      ref={scrollRef}
      showsVerticalScrollIndicator={SHOWS_SCROLL_INDICATOR}
      contentContainerStyle={{
        flexGrow: 1,
        gap: 16,
        padding: 16,
        paddingBottom: 0,
      }}
    >
      <SettingsSectionHeader
        icon={Palette}
        title="Personalization"
        description="Make asocialmedia feel like yours"
      />
      <SectionAnchor id="settings-appearance" tab="personalization">
        <SettingsCard>
          <SettingsCardHeading
            icon={Palette}
            title="Appearance"
            description="Saved on this device. Changes apply across the app."
          />
          <View accessibilityRole="radiogroup" style={{ gap: 10 }}>
            {OPTIONS.map((option) => {
              const Icon = option.icon;
              const checked = preference === option.value;
              return (
                <Pressable
                  key={option.value}
                  accessibilityLabel={option.label}
                  accessibilityRole="radio"
                  accessibilityState={{ checked }}
                  onPress={() => {
                    haptic();
                    setPreference(option.value);
                  }}
                  style={({ pressed }) => {
                    let backgroundColor = theme.cardBg;
                    if (checked) {
                      backgroundColor = isDark
                        ? "rgba(255, 149, 0, 0.12)"
                        : "rgba(255, 149, 0, 0.08)";
                    }
                    return {
                      alignItems: "center",
                      backgroundColor,
                      borderColor: checked ? "#e65500" : theme.cardBorder,
                      borderCurve: "continuous",
                      borderRadius: 14,
                      borderWidth: 1,
                      boxShadow: isDark
                        ? SURFACE_SHADOWS_DARK
                        : SURFACE_SHADOWS,
                      flexDirection: "row",
                      gap: 12,
                      justifyContent: "space-between",
                      padding: 12,
                      transform: pressed ? [{ translateY: 1 }] : [],
                    };
                  }}
                >
                  <View
                    style={{
                      alignItems: "center",
                      flex: 1,
                      flexDirection: "row",
                      gap: 12,
                      minWidth: 0,
                    }}
                  >
                    <Gradient3D
                      colors={option.colors}
                      radius={10}
                      shadows={option.shadows}
                      style={{ height: 34, width: 34 }}
                    >
                      <Icon color="#ffffff" size={17} />
                    </Gradient3D>
                    <Text
                      style={{
                        color: theme.inputText,
                        fontFamily: "SofiaProBold",
                        fontSize: 14,
                      }}
                    >
                      {option.label}
                    </Text>
                  </View>
                  <Radio3D checked={checked} />
                </Pressable>
              );
            })}
          </View>
        </SettingsCard>
      </SectionAnchor>
      <OfflineCard />
      <SettingsFooterArt tab="personalization" />
    </ScrollView>
  );
}
