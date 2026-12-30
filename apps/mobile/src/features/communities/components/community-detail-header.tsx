import { LinearGradient } from "expo-linear-gradient";
import type { ReactNode } from "react";
import { Text, View } from "react-native";
import type { LayoutChangeEvent } from "react-native";

import { useAppTheme } from "@/theme";

import { resolveCommunityAccentColor } from "../lib/community-accents";

export function CommunityDetailHeader({
  accentColor,
  actions,
  trailingAction,
  avatar,
  banner,
  children,
  handle,
  name,
  surfaceColor,
}: {
  accentColor: string | null;
  actions?: ReactNode;
  trailingAction?: ReactNode;
  avatar: ReactNode;
  banner: ReactNode;
  children: ReactNode;
  handle: string;
  name: string;
  surfaceColor?: string;
}) {
  const { isDark, theme } = useAppTheme();
  const surface = surfaceColor ?? theme.containerBg;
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
          colors={["transparent", surface]}
          style={{
            position: "absolute",
            left: 0,
            right: 0,
            bottom: 0,
            height: 64,
          }}
        />
      </View>
      <View className="gap-[16px] px-[16px] pb-[16px]">
        <View className="-mt-[24px] flex-row flex-wrap items-end gap-[12px]">
          <View className="min-w-0 grow basis-[218px] flex-row items-end gap-[12px]">
            <View
              className="rounded-[16px]"
              style={{
                backgroundColor: surface,
                boxShadow: `0 0 0 3px ${surface}`,
              }}
            >
              {avatar}
            </View>
            <View className="min-w-0 flex-1 gap-1 pb-1">
              <Text
                accessibilityRole="header"
                numberOfLines={1}
                className="font-sofiaProSoftBold text-[22px] leading-[24px]"
                style={{ color: theme.inputText }}
              >
                {name}
              </Text>
              <View className="flex-row flex-wrap items-center gap-x-3 gap-y-1">
                <Text
                  numberOfLines={1}
                  className={
                    trailingAction
                      ? "font-sofiaProSoft shrink text-[12px] sm:text-[13px]"
                      : "font-sofiaProSoft shrink text-[13px]"
                  }
                  style={{ color: theme.dividerText }}
                >
                  {handle}
                </Text>
                {children}
              </View>
            </View>
          </View>
          {trailingAction ? (
            <View className="ml-auto self-center">{trailingAction}</View>
          ) : null}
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
      className="h-[48px] flex-row items-center border-b"
      style={{
        backgroundColor: theme.containerBg,
        borderBottomColor: theme.cardBorder,
      }}
    >
      {children}
    </View>
  );
}
