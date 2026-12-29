import { worldSorts, worldStats } from "@asm/ui/lib/world-filters";
import type { WorldSort } from "@asm/ui/lib/world-filters";
import { outlets, outletThemes, sources } from "@asm/ui/lib/world-stories";
import type { Outlet, WorldPage, WorldStory } from "@asm/ui/lib/world-stories";
import { Image } from "expo-image";
import { useRouter } from "expo-router";
import {
  Check,
  ChevronDown,
  EyeOff,
  History,
  Pin,
  Settings2,
  X,
} from "lucide-react-native";
import { useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { Gradient3D } from "@/components/surface/gradient-3d";
import { IconButton3D } from "@/components/surface/icon-button-3d";
import { btnGray } from "@/components/surface/recipes";
import { useSidebarBack } from "@/components/surface/sidebar-reveal";
import { useSessionContext } from "@/features/auth/state/session";
import { SettingsCard } from "@/features/settings/components/settings-ui";
import { formatNumber } from "@/lib/format/format-number";
import { openExternalUrl } from "@/lib/interaction/open-url";
import { getApiBaseUrl } from "@/lib/network/api-env";
import { useAppTheme } from "@/theme";

import { persistPrefs, useOutletPrefs } from "./outlet-prefs";
import { logoFiles } from "./world-card";

export function WorldOutletMark({
  outlet,
  size,
}: {
  outlet: Outlet;
  size: number;
}) {
  return (
    <View
      style={{
        alignItems: "center",
        backgroundColor: "rgba(255,255,255,0.95)",
        borderRadius: size / 4,
        height: size,
        justifyContent: "center",
        overflow: "hidden",
        padding: size / 12,
        width: size,
      }}
    >
      {outlet === "toi" ? (
        <Text
          style={{
            color: "#dc2626",
            fontFamily: "SofiaProBold",
            fontSize: size / 3,
          }}
        >
          TOI
        </Text>
      ) : (
        <Image
          contentFit="contain"
          source={{
            uri: `${getApiBaseUrl()}/world/${logoFiles[outlet] ?? `${outlet}.png`}`,
          }}
          style={{ borderRadius: 2, height: "100%", width: "100%" }}
        />
      )}
    </View>
  );
}

interface WorldSidebarProps {
  page: WorldPage | null;
  selected: Outlet | "all";
  showAllSources: boolean;
  sort: WorldSort;
  updated: number;
  onClose: () => void;
  onSort: (sort: WorldSort) => void;
  onSelectSource: (outlet: Outlet) => void;
  onVisit: (story: WorldStory) => void;
}

export function WorldSidebar({
  page,
  selected,
  showAllSources,
  sort,
  updated,
  onClose,
  onSort,
  onSelectSource,
  onVisit,
}: WorldSidebarProps) {
  const { theme, isDark } = useAppTheme();
  const { user } = useSessionContext();
  const router = useRouter();
  const [tuning, setTuning] = useState(false);
  const [showSources, setShowSources] = useState(false);
  const { muted, pinned } = useOutletPrefs();
  const button = btnGray(isDark);
  useSidebarBack(true, () => (tuning ? setTuning(false) : onClose()));
  const name = selected === "all" ? "World" : outlets[selected];
  const overview =
    page?.overview ??
    worldStats(page?.stories ?? [], selected, page?.opens ?? {}, updated);
  const ranked =
    typeof overview.ranked === "boolean"
      ? overview.ranked
      : overview.ranked.length > 0;
  const handleTogglePin = (outlet: Outlet) => {
    persistPrefs(
      pinned.includes(outlet)
        ? pinned.filter((id) => id !== outlet)
        : [...pinned, outlet],
      muted.filter((id) => id !== outlet)
    );
  };
  const handleToggleMute = (outlet: Outlet) => {
    persistPrefs(
      pinned.filter((id) => id !== outlet),
      muted.includes(outlet)
        ? muted.filter((id) => id !== outlet)
        : [...muted, outlet]
    );
  };
  const rank = (outlet: Outlet) =>
    Number(muted.includes(outlet)) - Number(pinned.includes(outlet));
  return (
    <SafeAreaView style={{ flex: 1 }} edges={["top", "bottom", "right"]}>
      <View className="flex-row items-center gap-2 py-3 pr-3 pl-5">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Feed tuning"
          accessibilityState={{ expanded: tuning }}
          className="flex-1"
          onPress={() => setTuning((value) => !value)}
        >
          {({ pressed }) => {
            const tone = pressed ? button.pressed : button.resting;
            return (
              <Gradient3D
                colors={tone.colors}
                shadows={tone.shadows}
                radius={12}
                style={{
                  height: 40,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 8,
                  paddingHorizontal: 12,
                }}
              >
                <Settings2 size={16} color={tone.text} />
                <Text
                  className="font-sofiaProSoftBold text-sm"
                  style={{ color: tone.text }}
                >
                  Feed tuning
                </Text>
                <Text
                  numberOfLines={1}
                  className="font-sofiaProSoft flex-1 text-right text-xs"
                  style={{ color: tone.text }}
                >
                  {sort}
                </Text>
                <ChevronDown
                  size={16}
                  color={tone.text}
                  style={{
                    transform: [{ rotate: tuning ? "180deg" : "0deg" }],
                  }}
                />
              </Gradient3D>
            );
          }}
        </Pressable>
        <IconButton3D
          icon={X}
          size={40}
          accessibilityLabel="Close sidebar"
          onPress={onClose}
        />
      </View>
      <ScrollView
        key={tuning ? "tuning" : "overview"}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{
          paddingLeft: 20,
          paddingRight: 12,
          paddingBottom: 16,
          paddingTop: 4,
          gap: 12,
        }}
      >
        {tuning ? (
          <SettingsCard>
            {worldSorts.map((option) => (
              <Pressable
                key={option}
                accessibilityRole="button"
                accessibilityState={{ selected: option === sort }}
                className="flex-row items-center justify-between rounded-xl px-3 py-3"
                style={{
                  backgroundColor: option === sort ? "#ed7312" : "transparent",
                }}
                onPress={() => onSort(option)}
              >
                <Text
                  className="font-sofiaProSoftMed"
                  style={{ color: option === sort ? "white" : theme.inputText }}
                >
                  {option}
                </Text>
                {option === sort && <Check size={16} color="white" />}
              </Pressable>
            ))}
            {sort !== "Mixed" || pinned.length > 0 || muted.length > 0 ? (
              <Pressable
                accessibilityRole="button"
                className="items-center pt-3"
                onPress={() => {
                  onSort("Mixed");
                  persistPrefs([], []);
                }}
              >
                <Text
                  className="font-sofiaProSoftMed text-sm"
                  style={{ color: theme.inputText }}
                >
                  Reset feed tuning
                </Text>
              </Pressable>
            ) : null}
          </SettingsCard>
        ) : (
          <SettingsCard>
            <Text
              accessibilityRole="header"
              className="font-sofiaProSoftBold text-base"
              style={{ color: theme.inputText }}
            >
              {name} Stats
            </Text>
            {Object.entries(overview.stats).map(([label, value]) => (
              <View
                key={label}
                className="flex-row items-center justify-between gap-2 pt-3"
              >
                <Text
                  className="font-sofiaProSoft text-sm"
                  style={{ color: theme.dividerText }}
                >
                  {label}
                </Text>
                <Text
                  className="font-sofiaProSoftBold text-sm"
                  style={{ color: theme.inputText }}
                >
                  {formatNumber(value)}
                </Text>
              </View>
            ))}
          </SettingsCard>
        )}
        {tuning || showAllSources ? (
          <SettingsCard>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded: showSources }}
              className="flex-row items-center gap-2"
              onPress={() => setShowSources((value) => !value)}
            >
              <View className="flex-1">
                <Text
                  className="font-sofiaProSoftBold text-base"
                  style={{ color: theme.inputText }}
                >
                  {tuning ? "Tune outlets" : "All Sources"}
                </Text>
                <Text
                  className="font-sofiaProSoft text-xs"
                  style={{ color: theme.dividerText }}
                >
                  {tuning
                    ? `${pinned.length} pinned · ${muted.length} muted`
                    : `${sources.length} sources`}
                </Text>
              </View>
              <ChevronDown
                size={16}
                color={theme.dividerText}
                style={{
                  transform: [{ rotate: showSources ? "180deg" : "0deg" }],
                }}
              />
            </Pressable>
            {showSources &&
              sources
                .toSorted((a, b) => rank(a) - rank(b))
                .map((outlet) => {
                  const isPinned = pinned.includes(outlet);
                  const isMuted = muted.includes(outlet);
                  return (
                    <View
                      key={outlet}
                      className="flex-row items-center gap-2 pt-3"
                    >
                      <Pressable
                        className="flex-1 flex-row items-center gap-2"
                        accessibilityRole="button"
                        onPress={() => onSelectSource(outlet)}
                      >
                        <WorldOutletMark outlet={outlet} size={24} />
                        <View className="flex-1">
                          <Text
                            numberOfLines={1}
                            className="font-sofiaProSoftMed text-sm"
                            style={{
                              color: theme.inputText,
                              textDecorationLine: isMuted
                                ? "line-through"
                                : "none",
                            }}
                          >
                            {outlets[outlet]}
                          </Text>
                          <Text
                            numberOfLines={1}
                            className="font-sofiaProSoft text-xs"
                            style={{ color: theme.dividerText }}
                          >
                            {outletThemes[outlet].category}
                          </Text>
                        </View>
                      </Pressable>
                      {tuning && (
                        <>
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={`${isPinned ? "Unpin" : "Pin"} ${outlets[outlet]}`}
                            accessibilityState={{ selected: isPinned }}
                            className="size-9 items-center justify-center"
                            onPress={() => handleTogglePin(outlet)}
                          >
                            <Pin
                              size={16}
                              color={isPinned ? "#ed7312" : theme.dividerText}
                            />
                          </Pressable>
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={`${isMuted ? "Unmute" : "Mute"} ${outlets[outlet]}`}
                            accessibilityState={{ selected: isMuted }}
                            className="size-9 items-center justify-center"
                            onPress={() => handleToggleMute(outlet)}
                          >
                            <EyeOff
                              size={16}
                              color={isMuted ? "#ef4444" : theme.dividerText}
                            />
                          </Pressable>
                        </>
                      )}
                    </View>
                  );
                })}
          </SettingsCard>
        ) : null}
        {!tuning && (
          <>
            <SettingsCard>
              <Text
                accessibilityRole="header"
                className="font-sofiaProSoftBold text-base"
                style={{ color: theme.inputText }}
              >
                Popular on {name}
              </Text>
              {!ranked && (
                <Text
                  className="font-sofiaProSoft text-xs"
                  style={{ color: theme.dividerText }}
                >
                  {overview.popular.length
                    ? "Showing feed order"
                    : "No stories available."}
                </Text>
              )}
              {overview.popular.slice(0, 10).map((story) => (
                <Pressable
                  key={story.key}
                  accessibilityRole="link"
                  className="gap-1 py-2"
                  onPress={() => {
                    onVisit(story);
                    void openExternalUrl(story.url);
                  }}
                >
                  <Text
                    numberOfLines={2}
                    className="font-sofiaProSoftMed text-sm"
                    style={{ color: theme.inputText }}
                  >
                    {story.title}
                  </Text>
                  <Text
                    className="font-sofiaProSoft text-xs"
                    style={{ color: theme.dividerText }}
                  >
                    {outlets[story.source]}
                    {ranked &&
                      ` · ${selected === "hackernews" ? (story.points ?? 0) : (page?.opens[story.key] ?? 0)} ${selected === "hackernews" ? "points" : "opens"}`}
                  </Text>
                </Pressable>
              ))}
            </SettingsCard>
            {user && (
              <Pressable
                accessibilityRole="link"
                className="flex-row items-center gap-2 px-2 py-3"
                onPress={() => {
                  onClose();
                  router.push("/history");
                }}
              >
                <History color={theme.dividerText} size={16} />
                <Text
                  className="font-sofiaProSoftMed text-sm"
                  style={{ color: theme.inputText }}
                >
                  Recently visited posts
                </Text>
              </Pressable>
            )}
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
