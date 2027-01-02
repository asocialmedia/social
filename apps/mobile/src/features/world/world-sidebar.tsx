import { worldSourceGroups, worldStats } from "@asm/ui/lib/world-filters";
import type { WorldSort } from "@asm/ui/lib/world-filters";
import { outlets, sources } from "@asm/ui/lib/world-stories";
import type { Outlet, WorldPage, WorldStory } from "@asm/ui/lib/world-stories";
import { useRouter } from "expo-router";
import {
  ArrowDownUp,
  ArrowUpRight,
  ChevronDown,
  Clock,
  Flame,
  Globe,
  MessageCircle,
  Newspaper,
  Radio,
  X,
} from "lucide-react-native";
import type { ReactNode } from "react";
import { useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { SidebarSkeleton } from "@/components/feedback/sidebar-skeleton";
import { Gradient3D } from "@/components/surface/gradient-3d";
import { IconButton3D } from "@/components/surface/icon-button-3d";
import {
  btnGray,
  iconButton,
  ORANGE_GRADIENT,
  orangeSurfaceShadows,
  well3d,
} from "@/components/surface/recipes";
import { useSidebarBack } from "@/components/surface/sidebar-reveal";
import { useSessionContext } from "@/features/auth/state/session";
import { SourceMenu } from "@/features/feed/components/feed-source-menu";
import { SidebarRecents } from "@/features/home/components/sidebar-recents";
import { chipRaised } from "@/features/search/components/spotlight-recipes";
import { SettingsCard } from "@/features/settings/components/settings-ui";
import { formatNumber } from "@/lib/format/format-number";
import { openExternalUrl } from "@/lib/interaction/open-url";
import { useAppTheme } from "@/theme";

import { WorldOutletMark } from "./world-outlet-mark";
import { WorldPreferences } from "./world-preferences";

interface WorldSidebarProps {
  page: WorldPage | null;
  loading: boolean;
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
  loading,
  selected,
  showAllSources,
  sort,
  updated,
  onClose,
  onSort,
  onSelectSource,
  onVisit,
}: WorldSidebarProps) {
  const { isDark } = useAppTheme();
  const { user } = useSessionContext();
  const router = useRouter();
  const button = btnGray(isDark);
  useSidebarBack(true, onClose);
  const overview =
    page?.overview ??
    worldStats(page?.stories ?? [], selected, page?.opens ?? {}, updated);
  const ranked =
    typeof overview.ranked === "boolean"
      ? overview.ranked
      : overview.ranked.length > 0;
  const name = selected === "all" ? "World" : outlets[selected];
  return (
    <SafeAreaView style={{ flex: 1 }} edges={["top", "bottom", "right"]}>
      <View className="flex-row items-center gap-2 py-3 pr-3 pl-5">
        <SourceMenu
          attached
          label="Sort World"
          title="Sort World"
          renderTrigger={(pressed, expanded) => {
            const tone = pressed ? button.pressed : button.resting;
            return (
              <Gradient3D
                colors={tone.colors}
                shadows={tone.shadows}
                radius={16}
                borderRadius={
                  expanded
                    ? {
                        borderTopLeftRadius: 16,
                        borderTopRightRadius: 16,
                        borderBottomLeftRadius: 0,
                        borderBottomRightRadius: 0,
                      }
                    : undefined
                }
                style={{
                  height: 40,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 8,
                  paddingHorizontal: 12,
                }}
              >
                <ArrowDownUp size={16} color={tone.text} />
                <Text
                  className="font-sofiaProSoftBold text-sm"
                  style={{ color: tone.text }}
                >
                  Sort World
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
                    transform: [{ rotate: expanded ? "180deg" : "0deg" }],
                  }}
                />
              </Gradient3D>
            );
          }}
        >
          {() => <WorldPreferences sort={sort} onSort={onSort} />}
        </SourceMenu>
        <IconButton3D
          icon={X}
          size={40}
          accessibilityLabel="Close sidebar"
          onPress={onClose}
        />
      </View>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{
          paddingLeft: 20,
          paddingRight: 12,
          paddingBottom: 16,
          paddingTop: 4,
          gap: 12,
        }}
      >
        {loading ? (
          <WorldSidebarSkeleton showAllSources={showAllSources} />
        ) : (
          <>
            <StatsCard selected={selected} name={name} stats={overview.stats} />
            {showAllSources ? <AllSources onSelect={onSelectSource} /> : null}
            <PopularCard
              selected={selected}
              name={name}
              ranked={ranked}
              stories={overview.popular.slice(0, 10)}
              opens={page?.opens ?? {}}
              onVisit={onVisit}
            />
          </>
        )}
        {user ? (
          <SidebarRecents
            onClose={onClose}
            onOpenHistory={() => router.push("/history")}
          />
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

export function WorldSidebarSkeleton({
  showAllSources,
}: {
  showAllSources: boolean;
}) {
  return (
    <>
      <SettingsCard style={cardStyle}>
        <SidebarSkeleton section="worldStats" />
      </SettingsCard>
      {showAllSources ? (
        <SettingsCard style={cardStyle}>
          <SidebarSkeleton section="worldSources" />
        </SettingsCard>
      ) : null}
      <SettingsCard style={cardStyle}>
        <SidebarSkeleton section="worldStories" />
      </SettingsCard>
    </>
  );
}

const sourceGroups = worldSourceGroups();
const cardStyle = { padding: 16, gap: 12, borderRadius: 16 };

function Badge({
  value,
  rank = false,
  highlight = false,
}: {
  value: number;
  rank?: boolean;
  highlight?: boolean;
}) {
  const { isDark } = useAppTheme();
  const chip = chipRaised(isDark);
  return (
    <Gradient3D
      colors={highlight ? ORANGE_GRADIENT : chip.colors}
      shadows={highlight ? orangeSurfaceShadows(isDark) : chip.shadows}
      radius={rank ? 8 : 99}
      style={
        rank
          ? { height: 24, width: 24 }
          : { paddingHorizontal: 10, paddingVertical: 4 }
      }
    >
      <Text
        className="font-sofiaProSoftBold text-[11px] tabular-nums"
        style={{ color: highlight ? "white" : chip.text }}
      >
        {formatNumber(value)}
      </Text>
    </Gradient3D>
  );
}

function CardHeading({
  title,
  icon: Icon,
  outlet = "all",
  count,
  subtitle,
  children,
}: {
  title: string;
  icon: typeof Globe;
  outlet?: Outlet | "all";
  count?: number;
  subtitle?: string;
  children?: ReactNode;
}) {
  const { theme, isDark } = useAppTheme();
  return (
    <View className="flex-row items-center gap-2.5">
      {outlet === "all" ? (
        <Gradient3D
          colors={ORANGE_GRADIENT}
          shadows={orangeSurfaceShadows(isDark)}
          radius={12}
          style={{ width: 36, height: 36 }}
        >
          <Icon size={16} color="white" />
        </Gradient3D>
      ) : (
        <WorldOutletMark outlet={outlet} size={36} />
      )}
      <View className="flex-1 gap-0.5">
        <Text
          accessibilityRole="header"
          className="font-sofiaProSoftBold text-sm"
          style={{ color: theme.inputText }}
        >
          {title}
        </Text>
        {subtitle ? (
          <Text
            className="font-sofiaProSoft text-[11px]"
            style={{ color: theme.dividerText }}
          >
            {subtitle}
          </Text>
        ) : null}
      </View>
      {count !== undefined && <Badge value={count} />}
      {children}
    </View>
  );
}

function StatsCard({
  stats,
  selected,
  name,
}: {
  stats: Record<string, number>;
  selected: Outlet | "all";
  name: string;
}) {
  const { theme, isDark } = useAppTheme();
  const well = well3d(isDark);
  const entries = Object.entries(stats).map(([label, value], index) => {
    const icons: Record<string, typeof Globe> = {
      Stories: Newspaper,
      Sources: Radio,
      Points: Flame,
      Comments: MessageCircle,
    };
    return {
      label,
      value,
      Icon: icons[label] ?? Clock,
      color: ["#f97316", "#0ea5e9"][index] ?? theme.dividerText,
    };
  });
  const segments = entries.filter((item) => item.value > 0);
  return (
    <SettingsCard style={{ ...cardStyle, gap: 16 }}>
      <CardHeading
        title={`${name} Stats`}
        icon={Globe}
        outlet={selected}
        count={entries[0]?.value ?? 0}
      />
      {segments.length > 0 && (
        <View
          className="h-3.5 flex-row gap-0.5 rounded-full p-[3px]"
          style={{ backgroundColor: well.background, boxShadow: well.shadows }}
        >
          {segments.map(({ label, value, color }) => (
            <View
              key={label}
              className="rounded-full"
              style={{ flex: Math.log10(value + 1), backgroundColor: color }}
            />
          ))}
        </View>
      )}
      <View>
        {entries.map(({ label, value, color, Icon }, index) => (
          <View
            key={label}
            className="flex-row items-center gap-2.5"
            style={{
              borderTopColor: theme.cardBorder,
              borderTopWidth: index ? 1 : 0,
              paddingTop: index ? 10 : 0,
              paddingBottom: index === entries.length - 1 ? 0 : 10,
            }}
          >
            <Icon size={16} color={color} />
            <Text
              className="font-sofiaProSoft flex-1 text-sm"
              style={{ color: theme.inputText }}
            >
              {label}
            </Text>
            <Text
              className="font-sofiaProSoftBold text-sm tabular-nums"
              style={{ color: theme.inputText }}
            >
              {formatNumber(value)}
            </Text>
          </View>
        ))}
      </View>
    </SettingsCard>
  );
}

function AllSources({ onSelect }: { onSelect: (outlet: Outlet) => void }) {
  const { theme } = useAppTheme();
  const [expanded, setExpanded] = useState(true);
  return (
    <SettingsCard style={cardStyle}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="All Sources"
        accessibilityState={{ expanded }}
        onPress={() => setExpanded((value) => !value)}
      >
        <CardHeading
          title="All Sources"
          icon={Radio}
          count={sources.length}
          subtitle={`${sourceGroups.length} topics · Pick a feed`}
        >
          <ChevronDown
            size={15}
            color={theme.dividerText}
            style={{ transform: [{ rotate: expanded ? "180deg" : "0deg" }] }}
          />
        </CardHeading>
      </Pressable>
      {expanded && (
        <ScrollView
          showsVerticalScrollIndicator={false}
          nestedScrollEnabled
          style={{ maxHeight: 288 }}
          contentContainerStyle={{ gap: 12, paddingBottom: 12 }}
        >
          {sourceGroups.map((group) => (
            <View key={group.category} className="gap-1">
              <Text
                className="font-sofiaProSoftBold px-2 text-[10px] tracking-wider uppercase"
                style={{ color: theme.dividerText }}
              >
                {group.category}
              </Text>
              {group.outlets.map((outlet) => (
                <Pressable
                  key={outlet}
                  accessibilityRole="button"
                  accessibilityLabel={outlets[outlet]}
                  onPress={() => onSelect(outlet)}
                  className="min-h-11 flex-row items-center gap-2.5 rounded-xl px-2 py-1.5 active:opacity-60"
                >
                  <WorldOutletMark outlet={outlet} size={26} />
                  <Text
                    numberOfLines={1}
                    className="font-sofiaProSoftMed flex-1 text-[13px]"
                    style={{ color: theme.inputText }}
                  >
                    {outlets[outlet]}
                  </Text>
                  <ArrowUpRight size={14} color={theme.dividerText} />
                </Pressable>
              ))}
            </View>
          ))}
        </ScrollView>
      )}
    </SettingsCard>
  );
}

function PopularCard({
  stories,
  selected,
  ranked,
  name,
  opens,
  onVisit,
}: Pick<WorldSidebarProps, "selected" | "onVisit"> & {
  stories: WorldStory[];
  ranked: boolean;
  name: string;
  opens: Record<string, number>;
}) {
  const { theme, isDark } = useAppTheme();
  const arrow = iconButton(isDark);
  const hn = selected === "hackernews";
  return (
    <SettingsCard style={cardStyle}>
      <CardHeading
        title={`Popular on ${name}`}
        icon={Flame}
        outlet={selected}
        count={stories.length || undefined}
        subtitle={!ranked && stories.length ? "Showing feed order" : undefined}
      />
      {!stories.length && (
        <Text
          className="font-sofiaProSoft py-5 text-center text-xs"
          style={{ color: theme.dividerText }}
        >
          No stories available.
        </Text>
      )}
      {stories.map((story, index) => {
        const score = hn ? (story.points ?? 0) : (opens[story.key] ?? 0);
        const unit = score === 1 ? "open" : "opens";
        return (
          <Pressable
            key={story.key}
            accessibilityRole="link"
            className="flex-row items-start gap-2.5 pt-2.5 active:opacity-60"
            style={{
              borderTopWidth: index ? 1 : 0,
              borderTopColor: theme.cardBorder,
            }}
            onPress={() => {
              onVisit(story);
              void openExternalUrl(story.url);
            }}
          >
            <Badge rank value={index + 1} highlight={index === 0 && ranked} />
            <View className="flex-1 gap-1">
              <Text
                numberOfLines={2}
                className="font-sofiaProSoftBold text-[13px] leading-[18px]"
                style={{ color: theme.inputText }}
              >
                {story.title}
              </Text>
              {selected === "all" && (
                <View className="flex-row items-center gap-1">
                  <WorldOutletMark outlet={story.source} size={14} />
                  <Text
                    className="font-sofiaProSoft flex-1 text-[11px]"
                    numberOfLines={1}
                    style={{ color: theme.dividerText }}
                  >
                    {outlets[story.source]}
                  </Text>
                </View>
              )}
              {ranked && (
                <View className="flex-row items-center gap-1">
                  <Flame size={12} color="#f97316" />
                  <Text
                    className="font-sofiaProSoftMed text-[11px]"
                    style={{ color: theme.dividerText }}
                  >
                    {formatNumber(score)} {hn ? "points" : unit}
                  </Text>
                </View>
              )}
            </View>
            <View
              className="size-7 items-center justify-center rounded-full"
              style={{
                backgroundColor: arrow.background,
                boxShadow: arrow.shadows,
              }}
            >
              <ArrowUpRight size={14} color={arrow.color} />
            </View>
          </Pressable>
        );
      })}
    </SettingsCard>
  );
}
