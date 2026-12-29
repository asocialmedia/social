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
      <View className="px-4 pb-4">
        <View className="-mt-[32px] self-start">{avatar}</View>
        <View className="mt-3 flex-row flex-wrap items-center justify-between gap-x-4 gap-y-2.5">
          <View className="max-w-full">
            <Text
              accessibilityRole="header"
              numberOfLines={1}
              className="font-sofiaProSoftBold text-xl"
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
          {actions ? (
            <View className="max-w-full flex-row flex-wrap items-center justify-end gap-2">
              {actions}
            </View>
          ) : null}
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
      className="h-[48px] flex-row items-center gap-2.5 px-3"
      style={{
        backgroundColor: theme.containerBg,
      }}
    >
      {children}
      <View
        pointerEvents="none"
        className="absolute inset-x-0 bottom-0 z-10 h-px"
        style={{ backgroundColor: theme.cardBorder }}
      />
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
