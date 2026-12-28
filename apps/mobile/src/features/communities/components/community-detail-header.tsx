import { LinearGradient } from "expo-linear-gradient";
import { Clock, Flame, TrendingUp, Activity } from "lucide-react-native";
import type { ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import type { LayoutChangeEvent } from "react-native";

import { metaChip } from "@/components/surface/recipes";
import { useAppTheme } from "@/theme";

import { resolveCommunityAccentColor } from "../lib/community-accents";

export function CommunityDetailHeader({
  accentColor,
  actions,
  avatar,
  banner,
  children,
  handle,
  name,
}: {
  accentColor: string | null;
  actions: ReactNode;
  avatar: ReactNode;
  banner: ReactNode;
  children: ReactNode;
  handle: string;
  name: string;
}) {
  const { isDark, theme } = useAppTheme();
  const accent = resolveCommunityAccentColor(accentColor, isDark);
  return (
    <>
      <View
        className="h-[144px] overflow-hidden"
        style={{ backgroundColor: `${accent}38` }}
      >
        {banner}
        <LinearGradient
          colors={["transparent", theme.containerBg]}
          style={{
            position: "absolute",
            left: 0,
            right: 0,
            bottom: 0,
            height: 64,
          }}
        />
      </View>
      <View className="z-[3] px-4 pb-2">
        <View className="-mt-[32px] flex-row items-end justify-between gap-3">
          {avatar}
          <View className="shrink flex-row flex-wrap items-center justify-end gap-2 pb-1">
            {actions}
          </View>
        </View>
        <Text
          accessibilityRole="header"
          numberOfLines={1}
          className="font-sofiaProSoftBold mt-3 text-xl"
          style={{ color: theme.inputText }}
        >
          {name}
        </Text>
        <View className="flex-row flex-wrap items-center gap-x-1.5 gap-y-1">
          <Text
            numberOfLines={1}
            className="font-sofiaProSoft shrink text-sm"
            style={{ color: theme.dividerText }}
          >
            {handle}
          </Text>
          {children}
        </View>
      </View>
    </>
  );
}

export function CommunityToolbar({
  children,
  onLayout,
}: {
  children: ReactNode;
  onLayout?: (event: LayoutChangeEvent) => void;
}) {
  const { theme } = useAppTheme();
  return (
    <View
      onLayout={onLayout}
      className="h-[48px] flex-row items-center gap-2.5 border-b px-3"
      style={{
        backgroundColor: theme.containerBg,
        borderBottomColor: theme.cardBorder,
      }}
    >
      {children}
    </View>
  );
}

const sorts = {
  new: { Icon: Clock, label: "New" },
  top: { Icon: TrendingUp, label: "Top" },
  hot: { Icon: Flame, label: "Hot" },
  active: { Icon: Activity, label: "Active" },
};

export function CommunitySortTab({
  accentColor,
  value,
  selected,
  onPress,
  showIcon,
}: {
  accentColor: string | null;
  value: keyof typeof sorts;
  selected: boolean;
  onPress: () => void;
  showIcon: boolean;
}) {
  const { isDark, theme } = useAppTheme();
  const chip = metaChip(isDark);
  const { Icon, label } = sorts[value];
  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityLabel={label}
      accessibilityState={{ selected }}
      onPress={onPress}
      hitSlop={4}
      className="min-h-[34px] flex-row items-center gap-1.5 rounded-xl border px-2.5"
      style={
        selected
          ? {
              backgroundColor: chip.background,
              borderColor: chip.border,
              boxShadow: chip.shadows,
            }
          : { borderColor: "transparent" }
      }
    >
      {showIcon ? (
        <Icon
          size={15}
          color={
            selected
              ? resolveCommunityAccentColor(accentColor, isDark)
              : theme.dividerText
          }
        />
      ) : null}
      <Text
        style={{
          color: selected ? theme.inputText : theme.dividerText,
          fontFamily: selected ? "SofiaProBold" : "SofiaProMed",
          fontSize: 14,
        }}
      >
        {label}
      </Text>
    </Pressable>
  );
}
