import { LinearGradient } from "expo-linear-gradient";
import { Clock, Flame, TrendingUp, Activity } from "lucide-react-native";
import type { ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import type { LayoutChangeEvent } from "react-native";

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
        className="overflow-hidden"
        style={{ height: banner ? 144 : 104, backgroundColor: theme.cardBg }}
      >
        {banner ?? (
          <LinearGradient
            colors={[accent, "transparent"]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={{ flex: 1, opacity: 0.4 }}
          />
        )}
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
      <View className="gap-4 px-4 pb-2">
        <View className="-mt-7 flex-row items-end gap-3">
          <View
            className="rounded-[18px] p-[3px]"
            style={{ backgroundColor: theme.containerBg }}
          >
            {avatar}
          </View>
          <View className="min-w-0 flex-1 gap-1 pb-1">
            <Text
              accessibilityRole="header"
              numberOfLines={1}
              className="font-sofiaProSoftBold text-[22px] leading-6"
              style={{ color: theme.inputText }}
            >
              {name}
            </Text>
            <View className="flex-row flex-wrap items-center gap-x-3 gap-y-1">
              <Text
                numberOfLines={1}
                className="font-sofiaProSoft shrink text-[13px]"
                style={{ color: theme.dividerText }}
              >
                {handle}
              </Text>
              {children}
            </View>
          </View>
        </View>
        {actions ? (
          <View className="flex-row flex-wrap items-center gap-2.5">
            {actions}
          </View>
        ) : null}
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
  value,
  selected,
  onPress,
  showIcon,
}: {
  value: keyof typeof sorts;
  selected: boolean;
  onPress: () => void;
  showIcon: boolean;
}) {
  const { isDark, theme } = useAppTheme();
  const accent = resolveCommunityAccentColor("ember", isDark);
  const { Icon, label } = sorts[value];
  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityLabel={label}
      accessibilityState={{ selected }}
      onPress={onPress}
      className="h-12 grow flex-row items-center justify-center gap-1.5 px-2 active:opacity-70"
    >
      {selected ? (
        <View
          className="absolute bottom-1 h-1 w-6 rounded-full"
          style={{ backgroundColor: accent }}
        />
      ) : null}
      {showIcon ? (
        <Icon size={15} color={selected ? accent : theme.dividerText} />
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
