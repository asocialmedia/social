// Native port of web's `network-panels/feed-tuning-card.tsx`: shows the
// synced FeedSource selector (All networks / asocialmedia / Bluesky / Mastodon) with
// custom brand 3D cards plus the active recommendation profile pills and a
// Manage shortcut straight to the profiles subpage.
import type {
  FeedSource,
  NetworkPreferences,
  NetworkSettings,
} from "@asm/protocols/discovery";
import { Image } from "expo-image";
import { useRouter } from "expo-router";
import {
  ArrowUpRight,
  Brain,
  Check,
  RotateCcw,
  Rss,
  SlidersHorizontal,
} from "lucide-react-native";
import type { ReactNode } from "react";
import { useEffect } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import Svg, { Circle } from "react-native-svg";

import asmLogo from "@/assets/images/asm.png";
import { Gradient3D } from "@/components/surface/gradient-3d";
import {
  ORANGE_GRADIENT,
  blueskySurfaceShadows,
  orangeSurfaceShadows,
  themeText,
} from "@/components/surface/recipes";
import { BlueskyIcon } from "@/features/feed/components/bluesky-icon";
import { MastodonIcon } from "@/features/feed/components/mastodon-icon";
import {
  hydrateFeedSource,
  useFeedSourceStore,
} from "@/features/feed/state/feed-source-store";
import { chip3d } from "@/features/messages/lib/message-recipes";
import {
  SettingsButton,
  SettingsCard,
  SettingsCardHeading,
} from "@/features/settings/components/settings-ui";
import { SectionAnchor } from "@/features/settings/lib/settings-scroll";
import { haptic } from "@/lib/interaction/haptics";
import { SURFACE_SHADOWS, SURFACE_SHADOWS_DARK, useAppTheme } from "@/theme";

const ALL_GRADIENT = ["#3f3f46", "#18181b"] as const;
const ALL_SHADOWS =
  "inset 0 0 0 1px rgba(255,255,255,0.22), inset 0 1.5px 2px rgba(255,255,255,0.3), 0 1px 2px rgba(0,0,0,0.22), 0 4px 10px -2px rgba(0,0,0,0.3)";
const MASTODON_GRADIENT = ["#6364ff", "#563acc"] as const;
const BLUESKY_GRADIENT = ["#159dff", "#0866df"] as const;
const ASM_TILE_GRADIENT = ["#ffffff", "#f3f4f6"] as const;
const ASM_TILE_SHADOWS =
  "inset 0 0 0 1px rgba(255,255,255,0.9), 0 0 0 1px rgba(0,0,0,0.08), 0 1px 3px rgba(0,0,0,0.08)";
const ON_BRAND_TILE_STYLE = {
  backgroundColor: "rgba(255,255,255,0.16)",
  borderColor: "rgba(255,255,255,0.38)",
  borderWidth: 1,
  boxShadow:
    "inset 0 1px 1px rgba(255,255,255,0.34), inset 0 -1px 2px rgba(0,25,70,0.16), 0 1px 2px rgba(0,30,80,0.18)",
} as const;

function AllNetworksMark({ color }: { color: string }) {
  return (
    <Svg fill="none" height={18} viewBox="0 0 16 16" width={18}>
      <Circle cx={6.3} cy={8} r={4.3} stroke={color} strokeWidth={1.5} />
      <Circle
        cx={9.7}
        cy={8}
        opacity={0.55}
        r={4.3}
        stroke={color}
        strokeWidth={1.5}
      />
    </Svg>
  );
}

const SOURCE_OPTIONS: readonly {
  description: string;
  label: string;
  value: FeedSource;
}[] = [
  {
    description: "asocialmedia, Bluesky, Mastodon and RSS",
    label: "All networks",
    value: "all",
  },
  {
    description: "Local communities and posts",
    label: "asocialmedia",
    value: "asm",
  },
  {
    description: "Public AT Protocol discovery",
    label: "Bluesky",
    value: "bluesky",
  },
  {
    description: "Public posts from the Fediverse",
    label: "Mastodon",
    value: "mastodon",
  },
];

function SourceOptionCard({
  description,
  label,
  onPress,
  selected,
  value,
}: {
  description: string;
  label: string;
  onPress: () => void;
  selected: boolean;
  value: FeedSource;
}) {
  const { isDark, theme } = useAppTheme();
  const chip = chip3d(isDark);
  const foreground = selected ? "#ffffff" : theme.inputText;
  const muted = selected ? "rgba(255,255,255,0.85)" : theme.dividerText;

  let tileColors: readonly [string, string] = ALL_GRADIENT;
  let tileShadows = ALL_SHADOWS;
  if (value === "asm") {
    tileColors = ORANGE_GRADIENT;
    tileShadows = orangeSurfaceShadows(isDark);
  } else if (value === "bluesky") {
    tileColors = BLUESKY_GRADIENT;
    tileShadows = blueskySurfaceShadows(isDark);
  } else if (value === "mastodon") {
    tileColors = MASTODON_GRADIENT;
    tileShadows = blueskySurfaceShadows(isDark);
  }

  let mark: ReactNode = <AllNetworksMark color="#ffffff" />;
  if (value === "asm") {
    mark = (
      <Image contentFit="contain" source={asmLogo} style={styles.asmLogo} />
    );
  } else if (value === "bluesky") {
    mark = <BlueskyIcon color="#ffffff" />;
  } else if (value === "mastodon") {
    mark = <MastodonIcon reversed />;
  }

  let iconTile: ReactNode;
  if (value === "asm") {
    iconTile = (
      <Gradient3D
        colors={ASM_TILE_GRADIENT}
        radius={12}
        shadows={ASM_TILE_SHADOWS}
        style={styles.iconTile}
      >
        {mark}
      </Gradient3D>
    );
  } else if (selected) {
    iconTile = (
      <View style={[styles.iconTile, ON_BRAND_TILE_STYLE]}>{mark}</View>
    );
  } else {
    iconTile = (
      <Gradient3D
        colors={tileColors}
        radius={12}
        shadows={
          value === "all" && !isDark
            ? "inset 0 0 0 1px rgba(255,255,255,0.7), inset 0 1.5px 2px rgba(255,255,255,0.9), 0 1px 2px rgba(0,0,0,0.08)"
            : tileShadows
        }
        style={styles.iconTile}
      >
        {value === "all" && !isDark ? (
          <AllNetworksMark color={theme.inputText} />
        ) : (
          mark
        )}
      </Gradient3D>
    );
  }

  const inner = (
    <View style={styles.cardBody}>
      <View style={styles.cardLead}>
        {iconTile}
        <View style={styles.cardCopy}>
          <Text style={[styles.cardLabel, { color: foreground }]}>{label}</Text>
          <Text style={[styles.cardDescription, { color: muted }]}>
            {description}
          </Text>
        </View>
      </View>
      <View
        style={[
          styles.checkCircle,
          selected
            ? ON_BRAND_TILE_STYLE
            : { borderColor: chip.border, borderWidth: 1 },
        ]}
      >
        {selected ? <Check color="#ffffff" size={14} strokeWidth={3} /> : null}
      </View>
    </View>
  );

  return (
    <Pressable
      accessibilityLabel={`${label}. ${description}`}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      onPress={() => {
        haptic();
        onPress();
      }}
    >
      {({ pressed }) =>
        selected ? (
          <Gradient3D
            colors={tileColors}
            radius={16}
            shadows={tileShadows}
            style={[styles.card, pressed ? styles.pressed : null]}
          >
            {inner}
          </Gradient3D>
        ) : (
          <View
            style={[
              styles.card,
              {
                backgroundColor: theme.cardBg,
                borderColor: theme.cardBorder,
                borderWidth: 1,
                boxShadow: isDark ? SURFACE_SHADOWS_DARK : SURFACE_SHADOWS,
              },
              pressed ? styles.pressed : null,
            ]}
          >
            {inner}
          </View>
        )
      }
    </Pressable>
  );
}

export function FeedTuningCard({
  onManageProfiles,
  persona,
  preferences,
  ready,
  save,
}: {
  onManageProfiles: () => void;
  persona: NetworkSettings["persona"];
  preferences: NetworkPreferences;
  ready: boolean;
  save: (preferences: NetworkPreferences) => Promise<boolean>;
}) {
  const { isDark, theme } = useAppTheme();
  const router = useRouter();
  const text = themeText(isDark);
  const chip = chip3d(isDark);
  const source = useFeedSourceStore((state) => state.source);
  const setSource = useFeedSourceStore((state) => state.setSource);

  useEffect(() => {
    void hydrateFeedSource();
  }, []);

  const activeProfile = preferences.profiles.find(
    (entry) => entry.id === preferences.activeProfileId
  );

  let summary = "No interests yet";
  if (activeProfile) {
    summary = `${activeProfile.interests.length} ${activeProfile.interests.length === 1 ? "interest" : "interests"}`;
  }
  summary +=
    persona.signalCount > 0
      ? ` · learning from ${persona.signalCount} recent interactions`
      : " · learning starts as you browse";

  return (
    <SectionAnchor id="settings-feed-tuning" tab="network">
      <SettingsCard style={styles.container}>
        <View style={styles.headerRow}>
          <View style={styles.headerCopy}>
            <SettingsCardHeading
              description="Pick which networks fill your home feed and switch your active recommendation profile."
              icon={SlidersHorizontal}
              title="Feed tuning"
            />
          </View>
          {source === "all" ? null : (
            <SettingsButton
              leadingIcon={RotateCcw}
              label="Reset"
              onPress={() => setSource("all")}
              size="sm"
              tone="surface"
            />
          )}
        </View>

        <View accessibilityRole="radiogroup" style={styles.cards}>
          {SOURCE_OPTIONS.map((option) => (
            <SourceOptionCard
              description={option.description}
              key={option.value}
              label={option.label}
              onPress={() => setSource(option.value)}
              selected={source === option.value}
              value={option.value}
            />
          ))}
          <Pressable
            accessibilityLabel="RSS feeds. News and publisher feeds on World"
            accessibilityRole="button"
            onPress={() => {
              haptic();
              router.push("/world" as "/");
            }}
          >
            {({ pressed }) => (
              <View
                style={[
                  styles.card,
                  {
                    backgroundColor: theme.cardBg,
                    borderColor: theme.cardBorder,
                    borderWidth: 1,
                    boxShadow: isDark ? SURFACE_SHADOWS_DARK : SURFACE_SHADOWS,
                  },
                  pressed ? styles.pressed : null,
                ]}
              >
                <View style={styles.cardBody}>
                  <View style={styles.cardLead}>
                    <Gradient3D
                      colors={ORANGE_GRADIENT}
                      radius={12}
                      shadows={orangeSurfaceShadows(isDark)}
                      style={styles.iconTile}
                    >
                      <Rss color="#ffffff" size={20} strokeWidth={2.5} />
                    </Gradient3D>
                    <View style={styles.cardCopy}>
                      <Text
                        style={[styles.cardLabel, { color: theme.inputText }]}
                      >
                        RSS feeds
                      </Text>
                      <Text
                        style={[
                          styles.cardDescription,
                          { color: theme.dividerText },
                        ]}
                      >
                        News and publisher feeds on World
                      </Text>
                    </View>
                  </View>
                  <View
                    style={[
                      styles.checkCircle,
                      { borderColor: chip.border, borderWidth: 1 },
                    ]}
                  >
                    <ArrowUpRight color={theme.dividerText} size={14} />
                  </View>
                </View>
              </View>
            )}
          </Pressable>
        </View>

        <View
          style={[styles.profileSection, { borderTopColor: theme.cardBorder }]}
        >
          <View style={styles.profileHeader}>
            <View style={styles.profileTitleRow}>
              <Brain color={text.muted} size={14} />
              <Text style={[styles.profileTitle, { color: text.muted }]}>
                Recommendation profile
              </Text>
            </View>
            <Pressable
              accessibilityRole="button"
              hitSlop={6}
              onPress={onManageProfiles}
            >
              <Text style={[styles.manageLink, { color: text.muted }]}>
                Manage
              </Text>
            </Pressable>
          </View>

          <View style={styles.pills}>
            {preferences.profiles.map((entry) => {
              const active = entry.id === preferences.activeProfileId;
              return (
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ disabled: !ready, selected: active }}
                  disabled={!ready}
                  key={entry.id}
                  onPress={() => {
                    if (!active) {
                      haptic();
                      void save({
                        ...preferences,
                        activeProfileId: entry.id,
                      });
                    }
                  }}
                >
                  {active ? (
                    <Gradient3D
                      colors={ORANGE_GRADIENT}
                      radius={12}
                      shadows={orangeSurfaceShadows(isDark)}
                      style={styles.pill}
                    >
                      <Check color="#ffffff" size={13} strokeWidth={3} />
                      <Text style={styles.pillTextActive}>{entry.name}</Text>
                    </Gradient3D>
                  ) : (
                    <View
                      style={[
                        styles.pill,
                        {
                          backgroundColor: chip.background,
                          borderColor: chip.border,
                          borderWidth: 1,
                          boxShadow: chip.shadows,
                        },
                      ]}
                    >
                      <Text
                        style={[styles.pillText, { color: text.foreground }]}
                      >
                        {entry.name}
                      </Text>
                    </View>
                  )}
                </Pressable>
              );
            })}
          </View>

          <Text style={[styles.summary, { color: text.muted }]}>{summary}</Text>
        </View>
      </SettingsCard>
    </SectionAnchor>
  );
}

const styles = StyleSheet.create({
  asmLogo: { height: 24, width: 24 },
  card: {
    alignSelf: "stretch",
    borderCurve: "continuous",
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  cardBody: {
    alignItems: "center",
    flexDirection: "row",
    gap: 12,
    justifyContent: "space-between",
  },
  cardCopy: { flex: 1, minWidth: 0 },
  cardDescription: {
    fontFamily: "SofiaProReg",
    fontSize: 12,
    lineHeight: 16,
    marginTop: 2,
  },
  cardLabel: { fontFamily: "SofiaProBold", fontSize: 14 },
  cardLead: {
    alignItems: "center",
    flex: 1,
    flexDirection: "row",
    gap: 12,
    minWidth: 0,
  },
  cards: { gap: 10 },
  checkCircle: {
    alignItems: "center",
    borderRadius: 9999,
    height: 24,
    justifyContent: "center",
    width: 24,
  },
  container: { gap: 16 },
  headerCopy: { flex: 1, minWidth: 0 },
  headerRow: {
    alignItems: "flex-start",
    flexDirection: "row",
    gap: 12,
    justifyContent: "space-between",
  },
  iconTile: {
    alignItems: "center",
    borderCurve: "continuous",
    borderRadius: 12,
    height: 40,
    justifyContent: "center",
    width: 40,
  },
  manageLink: { fontFamily: "SofiaProMed", fontSize: 12 },
  pill: {
    alignItems: "center",
    borderCurve: "continuous",
    borderRadius: 12,
    flexDirection: "row",
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  pillText: { fontFamily: "SofiaProMed", fontSize: 12 },
  pillTextActive: {
    color: "#ffffff",
    fontFamily: "SofiaProBold",
    fontSize: 12,
  },
  pills: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  pressed: { transform: [{ translateY: 1 }] },
  profileHeader: {
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "space-between",
  },
  profileSection: { borderTopWidth: 1, gap: 10, paddingTop: 14 },
  profileTitle: { fontFamily: "SofiaProBold", fontSize: 12 },
  profileTitleRow: { alignItems: "center", flexDirection: "row", gap: 6 },
  summary: { fontFamily: "SofiaProReg", fontSize: 12, lineHeight: 16 },
});
