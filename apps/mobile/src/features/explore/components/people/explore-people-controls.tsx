import type { ExplorePeopleSourceFilter } from "@asm/protocols/discovery";
import { Image } from "expo-image";
import {
  Clock,
  RotateCcw,
  Search,
  SlidersHorizontal,
  UserCheck,
  UsersRound,
  X,
} from "lucide-react-native";
import { useState } from "react";
import {
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from "react-native";

import asmLogo from "@/assets/images/asm.png";
import { ZephLoader } from "@/components/feedback/zeph-loader";
import { Gradient3D } from "@/components/surface/gradient-3d";
import {
  blueskySurfaceShadows,
  ORANGE_GRADIENT,
  orangeSurfaceShadows,
  premiumInput,
  iconButton,
  well3d,
} from "@/components/surface/recipes";
import { BlueskyIcon } from "@/features/feed/components/bluesky-icon";
import { MastodonIcon } from "@/features/feed/components/mastodon-icon";
import { chip3d } from "@/features/messages/lib/message-recipes";
import { segmentKey } from "@/features/search/components/spotlight-recipes";
import { useAppTheme } from "@/theme";

const SOURCE_OPTIONS: readonly {
  label: string;
  value: ExplorePeopleSourceFilter;
}[] = [
  { label: "All", value: "all" },
  { label: "ASM", value: "asm" },
  { label: "Bluesky", value: "bluesky" },
  { label: "Mastodon", value: "mastodon" },
];

const MASTODON_GRADIENT = ["#6364ff", "#563acc"] as const;
const BLUESKY_GRADIENT = ["#159dff", "#0866df"] as const;

function PeopleSearchInput({
  fetching,
  onChange,
  value,
}: {
  fetching: boolean;
  onChange: (next: string) => void;
  value: string;
}) {
  const { isDark } = useAppTheme();
  const [focused, setFocused] = useState(false);
  const field = premiumInput(isDark, focused);
  return (
    <View style={styles.searchWrap}>
      <View pointerEvents="none" style={styles.searchLeading}>
        {fetching ? (
          <ZephLoader color="#f97316" style={styles.loader} variant="search" />
        ) : (
          <Search color={field.placeholder} size={16} />
        )}
      </View>
      <TextInput
        accessibilityLabel="Search people"
        autoCapitalize="none"
        autoComplete="off"
        autoCorrect={false}
        maxLength={80}
        onBlur={() => setFocused(false)}
        onChangeText={onChange}
        onFocus={() => setFocused(true)}
        placeholder="Search people"
        placeholderTextColor={field.placeholder}
        returnKeyType="search"
        style={[
          styles.searchInput,
          {
            backgroundColor: field.background,
            boxShadow: field.shadows,
            color: field.text,
          },
        ]}
        value={value}
      />
      {value ? (
        <Pressable
          accessibilityLabel="Clear search"
          accessibilityRole="button"
          hitSlop={8}
          onPress={() => onChange("")}
          style={styles.searchClear}
        >
          <X color={field.placeholder} size={15} />
        </Pressable>
      ) : null}
    </View>
  );
}

function SourceMark({
  active,
  source,
}: {
  active: boolean;
  source: ExplorePeopleSourceFilter;
}) {
  const { theme } = useAppTheme();
  if (source === "asm") {
    return (
      <Image
        contentFit="contain"
        source={asmLogo}
        style={[styles.asmMark, active ? { tintColor: "#ffffff" } : null]}
      />
    );
  }
  if (source === "mastodon") {
    return <MastodonIcon reversed={active} />;
  }
  if (source === "bluesky") {
    return <BlueskyIcon color={active ? "#ffffff" : "#0085ff"} size={14} />;
  }
  return (
    <UsersRound
      color={active ? theme.inputText : theme.dividerText}
      size={14}
    />
  );
}

export function ExplorePeopleControls({
  search,
  fetching,
  onSearch,
  followingOnly,
  hasActiveFilters,
  newOnly,
  onClearFilters,
  onSourceChange,
  onToggleFollowing,
  onToggleNew,
  sourceFilter,
}: {
  search: string;
  fetching: boolean;
  onSearch: (value: string) => void;
  followingOnly: boolean;
  hasActiveFilters: boolean;
  newOnly: boolean;
  onClearFilters: () => void;
  onSourceChange: (value: ExplorePeopleSourceFilter) => void;
  onToggleFollowing: () => void;
  onToggleNew: () => void;
  sourceFilter: ExplorePeopleSourceFilter;
}) {
  const { isDark, theme } = useAppTheme();
  const { width, fontScale } = useWindowDimensions();
  const compact = width - 32 < 320 * Math.max(1, fontScale);
  const [expanded, setExpanded] = useState(false);
  const filterCount = Number(newOnly) + Number(followingOnly);
  const toggle = iconButton(isDark);
  const neutral = segmentKey(isDark, "neutral");
  const well = well3d(isDark);
  const chip = chip3d(isDark);

  const renderFilterChip = ({
    active,
    icon,
    label,
    onPress,
  }: {
    active: boolean;
    icon: React.ReactNode;
    label: string;
    onPress: () => void;
  }) => (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      onPress={onPress}
      style={({ pressed }) => [
        styles.chipTouch,
        pressed ? { opacity: 0.85 } : null,
      ]}
    >
      {active ? (
        <Gradient3D
          colors={ORANGE_GRADIENT}
          radius={9999}
          shadows={orangeSurfaceShadows(isDark)}
          style={styles.chipActive}
        >
          {icon}
          <Text style={styles.chipActiveLabel}>{label}</Text>
        </Gradient3D>
      ) : (
        <View
          style={[
            styles.chip,
            {
              backgroundColor: chip.background,
              borderColor: chip.border,
              boxShadow: chip.shadows,
            },
          ]}
        >
          {icon}
          <Text style={[styles.chipLabel, { color: theme.dividerText }]}>
            {label}
          </Text>
        </View>
      )}
    </Pressable>
  );

  return (
    <View accessibilityLabel="Directory controls" style={styles.board}>
      <View className="flex-row items-center gap-2.5">
        <PeopleSearchInput
          fetching={fetching}
          value={search}
          onChange={onSearch}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`People filters${filterCount ? `, ${filterCount} active` : ""}`}
          accessibilityState={{ expanded }}
          onPress={() => setExpanded((value) => !value)}
          hitSlop={4}
          className="size-11 items-center justify-center rounded-xl"
          style={({ pressed }) => ({
            backgroundColor: toggle.background,
            boxShadow: toggle.shadows,
            opacity: pressed ? 0.75 : 1,
          })}
        >
          {expanded ? (
            <Gradient3D
              colors={neutral.colors}
              shadows={neutral.shadows}
              radius={12}
              style={StyleSheet.absoluteFill}
            />
          ) : null}
          <SlidersHorizontal
            size={18}
            color={filterCount || expanded ? "#f97316" : theme.inputText}
          />
          {filterCount ? (
            <View className="absolute -top-1 -right-1 size-4 items-center justify-center rounded-full bg-orange-600">
              <Text className="font-sofiaProSoftBold text-[10px] text-white">
                {filterCount}
              </Text>
            </View>
          ) : null}
        </Pressable>
      </View>
      <View
        style={[
          styles.deck,
          {
            backgroundColor: well.background,
            borderColor: well.border,
            boxShadow: well.shadows,
          },
        ]}
      >
        {SOURCE_OPTIONS.map((option) => {
          const active = sourceFilter === option.value;
          let labelColor = theme.dividerText;
          if (active) {
            labelColor = option.value === "all" ? theme.inputText : "#ffffff";
          }

          const inner = (
            <View style={styles.segmentContent}>
              <SourceMark active={active} source={option.value} />
              {!compact || active ? (
                <Text
                  numberOfLines={1}
                  style={[styles.segmentLabel, { color: labelColor }]}
                >
                  {option.label}
                </Text>
              ) : null}
            </View>
          );

          let segmentContent = <View style={styles.segmentIdle}>{inner}</View>;
          if (active && option.value === "asm") {
            segmentContent = (
              <Gradient3D
                colors={ORANGE_GRADIENT}
                radius={12}
                shadows={orangeSurfaceShadows(isDark)}
                style={styles.segmentActive}
              >
                {inner}
              </Gradient3D>
            );
          } else if (
            active &&
            (option.value === "bluesky" || option.value === "mastodon")
          ) {
            segmentContent = (
              <Gradient3D
                colors={
                  option.value === "mastodon"
                    ? MASTODON_GRADIENT
                    : BLUESKY_GRADIENT
                }
                radius={12}
                shadows={blueskySurfaceShadows(isDark)}
                style={styles.segmentActive}
              >
                {inner}
              </Gradient3D>
            );
          } else if (active) {
            segmentContent = (
              <Gradient3D
                colors={neutral.colors}
                shadows={neutral.shadows}
                radius={12}
                style={styles.segmentActive}
              >
                {inner}
              </Gradient3D>
            );
          }

          return (
            <Pressable
              accessibilityLabel={`Filter by ${option.label}`}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              key={option.value}
              onPress={() => onSourceChange(option.value)}
              style={({ pressed }) => [
                styles.segmentTouch,

                pressed && !active ? { opacity: 0.75 } : null,
              ]}
            >
              {segmentContent}
            </Pressable>
          );
        })}
      </View>

      {expanded ? (
        <View style={styles.chipRow}>
          {renderFilterChip({
            active: newOnly,
            icon: (
              <Clock
                color={newOnly ? "#ffffff" : theme.dividerText}
                size={13}
              />
            ),
            label: "New joins",
            onPress: onToggleNew,
          })}
          {renderFilterChip({
            active: followingOnly,
            icon: (
              <UserCheck
                color={followingOnly ? "#ffffff" : theme.dividerText}
                size={13}
              />
            ),
            label: "Following",
            onPress: onToggleFollowing,
          })}
          {hasActiveFilters ? (
            <Pressable
              accessibilityLabel="Reset filters"
              accessibilityRole="button"
              hitSlop={6}
              onPress={onClearFilters}
              style={({ pressed }) => [
                styles.resetButton,
                { opacity: pressed ? 0.65 : 1 },
              ]}
            >
              <RotateCcw color={theme.dividerText} size={12} />
              <Text style={[styles.resetLabel, { color: theme.dividerText }]}>
                Reset
              </Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  asmMark: { height: 14, width: 14 },
  board: {
    gap: 10,
  },
  chip: {
    alignItems: "center",
    borderRadius: 9999,
    borderWidth: 1,
    flexDirection: "row",
    gap: 6,
    height: 32,
    paddingHorizontal: 12,
  },
  chipActive: {
    alignItems: "center",
    borderRadius: 9999,
    flexDirection: "row",
    gap: 6,
    height: 32,
    paddingHorizontal: 12,
  },
  chipActiveLabel: {
    color: "#ffffff",
    fontFamily: "SofiaProBold",
    fontSize: 12,
  },
  chipLabel: {
    fontFamily: "SofiaProMed",
    fontSize: 12,
  },
  chipRow: {
    alignItems: "center",
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  chipTouch: {
    borderRadius: 9999,
  },
  deck: {
    borderRadius: 16,
    borderWidth: 1,
    flexDirection: "row",
    gap: 2,
    padding: 4,
  },
  loader: { height: 16, width: 16 },
  resetButton: {
    alignItems: "center",
    flexDirection: "row",
    gap: 4,
    minHeight: 34,
    paddingHorizontal: 8,
  },
  resetLabel: {
    fontFamily: "SofiaProMed",
    fontSize: 12,
  },
  searchClear: {
    alignItems: "center",
    height: 44,
    justifyContent: "center",
    position: "absolute",
    right: 0,
    top: 0,
    width: 40,
  },
  searchInput: {
    borderCurve: "continuous",
    borderRadius: 12,
    fontFamily: "SofiaProReg",
    fontSize: 15,
    height: 44,
    paddingLeft: 36,
    paddingRight: 40,
  },
  searchLeading: {
    alignItems: "center",
    height: 44,
    justifyContent: "center",
    left: 12,
    position: "absolute",
    top: 0,
    width: 16,
    zIndex: 1,
  },
  searchWrap: {
    flex: 1,
    minWidth: 0,
    position: "relative",
  },
  segmentActive: {
    alignItems: "center",
    borderRadius: 12,
    flexDirection: "row",
    minHeight: 36,
    justifyContent: "center",
    paddingHorizontal: 5,
  },
  segmentContent: {
    alignItems: "center",
    flexDirection: "row",
    gap: 5,
    justifyContent: "center",
  },
  segmentIdle: {
    alignItems: "center",
    borderRadius: 12,
    flexDirection: "row",
    minHeight: 36,
    justifyContent: "center",
    paddingHorizontal: 5,
  },
  segmentLabel: {
    fontFamily: "SofiaProBold",
    fontSize: 12,
  },
  segmentTouch: {
    minWidth: 0,
    flexGrow: 1,
    flexShrink: 1,
  },
});
