import {
  worldOutletOptions,
  worldSortDescriptions,
  worldSorts,
} from "@asm/ui/lib/world-filters";
import type { WorldSort } from "@asm/ui/lib/world-filters";
import { outlets, outletThemes, sources } from "@asm/ui/lib/world-stories";
import type { Outlet } from "@asm/ui/lib/world-stories";
import {
  Check,
  ChevronDown,
  Clock,
  EyeOff,
  Flame,
  History,
  MousePointerClick,
  Pin,
  Shuffle,
  SlidersHorizontal,
} from "lucide-react-native";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";

import { Gradient3D } from "@/components/surface/gradient-3d";
import {
  ORANGE_GRADIENT,
  orangeSurfaceShadows,
} from "@/components/surface/recipes";
import { HnSearchBar } from "@/features/hackernews/components/hn-search-bar";
import { chipRaised } from "@/features/search/components/spotlight-recipes";
import {
  SettingsButton,
  SettingsCard,
  SettingsDialogIcon,
} from "@/features/settings/components/settings-ui";
import { useAppTheme } from "@/theme";

import { persistPrefs, useOutletPrefs } from "./outlet-prefs";
import { WorldOutletMark } from "./world-outlet-mark";

const icons = {
  Mixed: Shuffle,
  Latest: Clock,
  Trending: Flame,
  "Most opened": MousePointerClick,
  Oldest: History,
};

export function WorldPreferences({
  sort,
  onSort,
}: {
  sort: WorldSort;
  onSort: (value: WorldSort) => void;
}) {
  const { theme, isDark } = useAppTheme();
  const { muted, pinned } = useOutletPrefs();
  const [manage, setManage] = useState(false);
  const [query, setQuery] = useState("");
  const chip = chipRaised(isDark);
  const customized = pinned.length > 0 || muted.length > 0;
  const matches = manage
    ? worldOutletOptions(query, new Set(pinned), new Set(muted))
    : [];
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
  return (
    <SettingsCard style={{ padding: 10, gap: 6 }}>
      {worldSorts.map((option) => {
        const Icon = icons[option];
        const active = sort === option;
        const filled = active && option !== "Mixed";
        const body = (
          <View className="flex-row items-center gap-2.5 rounded-xl px-2.5 py-2">
            {active && !filled ? (
              <SettingsDialogIcon icon={Icon} />
            ) : (
              <View
                className="size-8 items-center justify-center rounded-lg"
                style={{
                  backgroundColor: filled
                    ? "rgba(255,255,255,0.2)"
                    : chip.colors[0],
                  boxShadow: filled ? undefined : chip.shadows,
                }}
              >
                <Icon color={filled ? "white" : theme.dividerText} size={16} />
              </View>
            )}
            <View className="flex-1">
              <Text
                className="font-sofiaProSoftBold text-[13px]"
                style={{ color: filled ? "white" : theme.inputText }}
              >
                {option}
              </Text>
              <Text
                className="font-sofiaProSoft text-[11px]"
                style={{
                  color: filled ? "rgba(255,255,255,0.85)" : theme.dividerText,
                }}
              >
                {worldSortDescriptions[option]}
              </Text>
            </View>
            {active && (
              <Check
                color={filled ? "white" : "#f97316"}
                size={16}
                strokeWidth={3}
              />
            )}
          </View>
        );
        return (
          <Pressable
            key={option}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
            onPress={() => onSort(option)}
            className="active:opacity-75"
          >
            {active ? (
              <Gradient3D
                colors={filled ? ORANGE_GRADIENT : chip.colors}
                radius={12}
                shadows={filled ? orangeSurfaceShadows(isDark) : chip.shadows}
                style={{ alignItems: "stretch" }}
              >
                {body}
              </Gradient3D>
            ) : (
              body
            )}
          </Pressable>
        );
      })}
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: manage }}
        className="mt-1 flex-row items-center gap-2 border-t px-1 py-3"
        style={{ borderTopColor: theme.cardBorder }}
        onPress={() => setManage((value) => !value)}
      >
        <SlidersHorizontal size={16} color={theme.dividerText} />
        <View className="flex-1">
          <Text
            className="font-sofiaProSoftBold text-xs"
            style={{ color: theme.inputText }}
          >
            Tune outlets
          </Text>
          <Text
            className="font-sofiaProSoft text-[11px]"
            style={{ color: theme.dividerText }}
          >
            {customized
              ? `${pinned.length} pinned · ${muted.length} muted`
              : `${sources.length} sources`}
          </Text>
        </View>
        <Text
          className="font-sofiaProSoftMed text-[11px]"
          style={{ color: theme.dividerText }}
        >
          {manage ? "Hide" : "Manage"}
        </Text>
        <ChevronDown
          size={14}
          color={theme.dividerText}
          style={{ transform: [{ rotate: manage ? "180deg" : "0deg" }] }}
        />
      </Pressable>
      {manage && (
        <>
          <HnSearchBar
            label="Filter outlets"
            search={query}
            onSearchChange={setQuery}
          />
          {!matches.length && (
            <Text
              className="font-sofiaProSoft py-4 text-center text-xs"
              style={{ color: theme.dividerText }}
            >
              No matching outlets
            </Text>
          )}
          {matches.map((outlet) => {
            const isPinned = pinned.includes(outlet);
            const isMuted = muted.includes(outlet);
            return (
              <View key={outlet} className="flex-row items-center gap-1.5 py-1">
                <WorldOutletMark outlet={outlet} size={24} />
                <View className="flex-1">
                  <Text
                    numberOfLines={1}
                    className="font-sofiaProSoftMed text-[13px]"
                    style={{
                      color: theme.inputText,
                      textDecorationLine: isMuted ? "line-through" : "none",
                    }}
                  >
                    {outlets[outlet]}
                  </Text>
                  <Text
                    className="font-sofiaProSoft text-[11px]"
                    style={{ color: theme.dividerText }}
                  >
                    {outletThemes[outlet].category}
                  </Text>
                </View>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`${isPinned ? "Unpin" : "Pin"} ${outlets[outlet]}`}
                  accessibilityState={{ selected: isPinned }}
                  className="size-9 items-center justify-center rounded-lg"
                  style={{
                    backgroundColor: isPinned ? "#ec690c" : chip.colors[0],
                    boxShadow: chip.shadows,
                  }}
                  onPress={() => handleTogglePin(outlet)}
                >
                  <Pin
                    size={15}
                    color={isPinned ? "white" : theme.dividerText}
                  />
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`${isMuted ? "Unmute" : "Mute"} ${outlets[outlet]}`}
                  accessibilityState={{ selected: isMuted }}
                  className="size-9 items-center justify-center rounded-lg"
                  style={{
                    backgroundColor: isMuted
                      ? "rgba(239,68,68,0.2)"
                      : chip.colors[0],
                    boxShadow: chip.shadows,
                  }}
                  onPress={() => handleToggleMute(outlet)}
                >
                  <EyeOff
                    size={15}
                    color={isMuted ? "#ef4444" : theme.dividerText}
                  />
                </Pressable>
              </View>
            );
          })}
        </>
      )}
      {sort !== "Mixed" || customized ? (
        <SettingsButton
          block
          tone="gray"
          label="Reset World preferences"
          onPress={() => {
            onSort("Mixed");
            persistPrefs([], []);
          }}
        />
      ) : null}
    </SettingsCard>
  );
}
