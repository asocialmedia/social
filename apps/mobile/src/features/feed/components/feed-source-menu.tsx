// Home anchors tuning to the drawer button. Other feeds use a network picker.
import type { FeedSource } from "@asm/protocols/discovery";
import { Image } from "expo-image";
import { useRouter } from "expo-router";
import {
  Brain,
  Check,
  ChevronDown,
  RotateCcw,
  Settings2,
} from "lucide-react-native";
import type { ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import {
  Animated,
  Easing,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import type { ViewInstance } from "react-native";
import { useReducedMotion } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Circle } from "react-native-svg";

import asmLogo from "@/assets/images/asm.png";
import { Gradient3D } from "@/components/surface/gradient-3d";
import {
  RAIL_BUTTON,
  blueskySurfaceShadows,
  iconButton,
  btnGray,
  ORANGE_GRADIENT,
  orangeSurfaceShadows,
  panel3d,
} from "@/components/surface/recipes";
import { useSessionContext } from "@/features/auth/state/session";
import { chip3d, surface3d } from "@/features/messages/lib/message-recipes";
import { useNetworkSettings } from "@/features/network/state/use-network-settings";
import { chipRaised } from "@/features/search/components/spotlight-recipes";
import { haptic } from "@/lib/interaction/haptics";
import { useAppTheme } from "@/theme";

import {
  hydrateFeedSource,
  useFeedSourceStore,
} from "../state/feed-source-store";
import { BlueskyIcon } from "./bluesky-icon";
import { LemmyIcon } from "./lemmy-icon";
import { MastodonIcon } from "./mastodon-icon";
import type { MenuAnchor } from "./more-menu";

// text-primary, hsl(22.93 92.59% 52.35%).
const PRIMARY = "#f66b15";
const MASTODON_GRADIENT = ["#6364ff", "#563acc"] as const;
const BLUESKY_GRADIENT = ["#159dff", "#0866df"] as const;
const PANEL_WIDTH = 304;
const SIDE_OFFSET = 8;
const EDGE_MARGIN = 12;
const ANIM_MS = 150;

// Two interlocking rings: "both networks in one stream".
function AllNetworksMark({ color }: { color: string }) {
  return (
    <Svg fill="none" height={16} viewBox="0 0 16 16" width={16}>
      <Circle cx={6.3} cy={8} r={4.3} stroke={color} strokeWidth={1.5} />
      <Circle
        cx={9.7}
        cy={8}
        opacity={0.5}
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
    description: "asocialmedia, Bluesky and Mastodon",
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

export function SourceRow({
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
  value: FeedSource | "lemmy";
}) {
  const { isDark, theme } = useAppTheme();
  const filled = selected && value !== "all" && value !== "lemmy";
  const foreground = filled ? "#ffffff" : theme.inputText;
  const muted = filled ? "rgba(255, 255, 255, 0.8)" : theme.dividerText;
  let mark: ReactNode = (
    <AllNetworksMark color={selected ? foreground : muted} />
  );
  if (value === "asm") {
    mark = (
      <Image
        contentFit="contain"
        source={asmLogo}
        style={styles.asmMark}
        tintColor={filled ? "#ffffff" : undefined}
      />
    );
  } else if (value === "lemmy") {
    mark = <LemmyIcon size={18} />;
  } else if (value === "mastodon") {
    mark = <MastodonIcon reversed={filled} />;
  } else if (value === "bluesky") {
    // Web's `text-sky-500` idle tone; white on its own blue fill.
    mark = <BlueskyIcon color={filled ? "#ffffff" : "#0ea5e9"} />;
  }
  const body = (
    <>
      <View style={styles.mark}>{mark}</View>
      <View style={styles.rowText}>
        <Text style={[styles.rowLabel, { color: foreground }]}>{label}</Text>
        <Text style={[styles.rowDescription, { color: muted }]}>
          {description}
        </Text>
      </View>
      {selected ? <Check color={foreground} size={16} strokeWidth={3} /> : null}
    </>
  );
  let surface: ReactNode;
  if (filled) {
    const externalGradient =
      value === "mastodon" ? MASTODON_GRADIENT : BLUESKY_GRADIENT;
    surface = (
      <Gradient3D
        colors={value === "asm" ? ORANGE_GRADIENT : externalGradient}
        radius={12}
        shadows={
          value === "asm"
            ? orangeSurfaceShadows(isDark)
            : blueskySurfaceShadows(isDark)
        }
        style={styles.row}
      >
        {body}
      </Gradient3D>
    );
  } else if (selected) {
    // The neutral selection sits a step above the panel (`surface-3d bg-card`).
    const recipe = surface3d(isDark);
    surface = (
      <View
        style={[
          styles.row,
          {
            backgroundColor: theme.cardBg,
            borderColor: recipe.border,
            borderWidth: 1,
            boxShadow: recipe.shadows,
          },
        ]}
      >
        {body}
      </View>
    );
  } else {
    surface = <View style={styles.row}>{body}</View>;
  }
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={description}
      accessibilityState={{ selected }}
      onPress={onPress}
      style={({ pressed }) => ({
        transform: [{ translateY: pressed ? 1 : 0 }],
      })}
    >
      {surface}
    </Pressable>
  );
}

export function FeedSourceMenu({
  following,
  onNavigate,
  sidebar = false,
  rail = false,
}: {
  following: boolean;
  onNavigate?: () => void;
  sidebar?: boolean;
  rail?: boolean;
}) {
  const { isDark, theme } = useAppTheme();
  const { user } = useSessionContext();
  const network = useNetworkSettings({ optimistic: true });
  const router = useRouter();
  const source = useFeedSourceStore((state) => state.source);
  const setSource = useFeedSourceStore((state) => state.setSource);
  useEffect(() => {
    void hydrateFeedSource();
  }, []);
  const neutral = btnGray(isDark).resting;
  const chip = chipRaised(isDark);
  const { preferences } = network.settings;
  const activeProfile = preferences.profiles.find(
    (profile) => profile.id === preferences.activeProfileId
  );
  let summary = "Loading profiles…";
  if (network.ready) {
    const count = activeProfile?.interests.length ?? 0;
    const interests = activeProfile
      ? `${count} ${count === 1 ? "interest" : "interests"}`
      : "No interests yet";
    const signals = network.settings.persona.signalCount;
    summary = `${interests}${
      signals > 0
        ? ` · learning from ${signals} recent interactions`
        : " · learning starts as you browse"
    }`;
  }

  const options = (close: () => void) => (
    <>
      {sidebar && user ? (
        <View
          style={[styles.profiles, { borderBottomColor: theme.cardBorder }]}
        >
          <View style={styles.profilesHead}>
            <View style={styles.legend}>
              <Brain color={theme.dividerText} size={14} />
              <Text style={[styles.legendText, { color: theme.dividerText }]}>
                Recommendation profile
              </Text>
            </View>
            <Pressable
              accessibilityRole="link"
              hitSlop={6}
              onPress={() => {
                close();
                onNavigate?.();
                router.push("/settings?tab=network&section=profiles");
              }}
            >
              <Text style={[styles.manage, { color: theme.dividerText }]}>
                Manage
              </Text>
            </Pressable>
          </View>
          <View style={styles.pills}>
            {preferences.profiles.map((profile) => {
              const active = profile.id === preferences.activeProfileId;
              const disabled = !network.ready;
              const label = (
                <>
                  {active ? (
                    <Check color="#ffffff" size={12} strokeWidth={3} />
                  ) : null}
                  <Text
                    style={[
                      styles.pillText,
                      { color: active ? "#ffffff" : neutral.text },
                    ]}
                  >
                    {profile.name}
                  </Text>
                </>
              );
              return (
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ disabled, selected: active }}
                  disabled={disabled}
                  key={profile.id}
                  onPress={() => {
                    if (active) {
                      return;
                    }
                    void network.save({
                      ...preferences,
                      activeProfileId: profile.id,
                    });
                  }}
                  style={disabled ? styles.disabled : undefined}
                >
                  <Gradient3D
                    colors={active ? ORANGE_GRADIENT : chip.colors}
                    radius={8}
                    shadows={
                      active ? orangeSurfaceShadows(isDark) : chip.shadows
                    }
                    style={styles.pill}
                  >
                    {label}
                  </Gradient3D>
                </Pressable>
              );
            })}
          </View>
          <Text style={[styles.summary, { color: theme.dividerText }]}>
            {summary}
          </Text>
        </View>
      ) : null}

      {sidebar && user ? (
        <Pressable
          accessibilityRole="link"
          className="mb-2 flex-row items-center gap-2 rounded-xl px-2 py-2"
          onPress={() => {
            close();
            onNavigate?.();
            router.push("/bluesky-feeds");
          }}
        >
          <BlueskyIcon size={16} color="#159dff" />
          <Text
            style={{ color: theme.inputText }}
            className="font-sofiaProSoftBold flex-1 text-xs"
          >
            Feeds and Starter Packs{" "}
            {preferences.blueskyFeeds?.length
              ? `(${preferences.blueskyFeeds.length})`
              : ""}
          </Text>
        </Pressable>
      ) : null}
      <View style={styles.rows}>
        {SOURCE_OPTIONS.map((option) => (
          <SourceRow
            description={option.description}
            key={option.value}
            label={option.label}
            onPress={() => setSource(option.value)}
            selected={source === option.value}
            value={option.value}
          />
        ))}
      </View>

      {following ? (
        <Text style={[styles.footnote, { color: theme.dividerText }]}>
          Following shows asocialmedia, Bluesky and Mastodon accounts you follow
          here.
        </Text>
      ) : null}
    </>
  );
  const label = `Feed settings, source: ${source}`;
  return (
    <SourceMenu
      rail={rail}
      label={label}
      attached={sidebar}
      title={sidebar ? "Feed tuning" : "Select network"}
      onReset={source === "all" ? undefined : () => setSource("all")}
      renderTrigger={
        sidebar
          ? (pressed, expanded) => {
              const tone = pressed ? btnGray(isDark).pressed : neutral;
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
                    minHeight: 44,
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 8,
                    paddingHorizontal: 12,
                    paddingVertical: 5,
                  }}
                >
                  <Settings2 color={tone.text} size={16} />
                  <View className="flex-1">
                    <Text
                      className="font-sofiaProSoftMed text-sm leading-tight"
                      style={{ color: tone.text }}
                    >
                      Feed tuning
                    </Text>
                    <Text
                      className="font-sofiaProSoft text-xs"
                      numberOfLines={1}
                      style={{ color: tone.text, opacity: 0.8 }}
                    >
                      {
                        SOURCE_OPTIONS.find((option) => option.value === source)
                          ?.label
                      }
                    </Text>
                  </View>
                  <ChevronDown
                    color={tone.text}
                    size={16}
                    style={{
                      transform: [{ rotate: expanded ? "180deg" : "0deg" }],
                    }}
                  />
                </Gradient3D>
              );
            }
          : undefined
      }
    >
      {options}
    </SourceMenu>
  );
}

export function SourceMenu({
  attached = false,
  children,
  label,
  onReset,
  title,
  renderTrigger,
  rail = false,
}: {
  children: (close: () => void) => ReactNode;
  label: string;
  onReset?: () => void;
  title: string;
  attached?: boolean;
  renderTrigger?: (pressed: boolean, expanded: boolean) => ReactNode;
  rail?: boolean;
}) {
  const { isDark, theme } = useAppTheme();
  const window = useWindowDimensions();
  const reduceMotion = useReducedMotion();
  const insets = useSafeAreaInsets();
  const trigger = useRef<ViewInstance>(null);
  const [anchor, setAnchor] = useState<MenuAnchor | null>(null);
  // oxlint-disable-next-line react/hook-use-state -- single stable Animated.Value created once; no setter is ever needed
  const [progress] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (!anchor) {
      return;
    }
    if (reduceMotion) {
      progress.setValue(1);
      return;
    }
    progress.setValue(0);
    const enter = Animated.timing(progress, {
      duration: ANIM_MS,
      easing: Easing.bezier(0.25, 0.1, 0.25, 1),
      toValue: 1,
      useNativeDriver: true,
    });
    enter.start();
    return () => enter.stop();
  }, [anchor, progress, reduceMotion]);

  const customized = Boolean(onReset);
  const resting = rail ? RAIL_BUTTON : iconButton(isDark);
  const panel = panel3d(isDark);
  const chip = chip3d(isDark);
  const width = Math.min(
    attached && anchor ? anchor.width : PANEL_WIDTH,
    window.width - insets.left - insets.right - 2 * EDGE_MARGIN
  );
  const bottom = window.height - insets.bottom - EDGE_MARGIN;
  const top =
    attached && anchor
      ? anchor.y + anchor.height
      : Math.max(
          insets.top + EDGE_MARGIN,
          Math.min(
            bottom - 240,
            anchor ? anchor.y + anchor.height + SIDE_OFFSET : 0
          )
        );

  return (
    <View style={renderTrigger ? { flex: 1 } : undefined}>
      <Pressable
        accessibilityLabel={label}
        accessibilityRole="button"
        accessibilityState={{ expanded: Boolean(anchor) }}
        hitSlop={6}
        onPress={() => {
          haptic();
          trigger.current?.measureInWindow((x, y, triggerWidth, height) => {
            setAnchor({ height, width: triggerWidth, x, y });
          });
        }}
        ref={trigger}
        style={({ pressed }) =>
          renderTrigger
            ? undefined
            : [
                styles.trigger,
                rail && styles.railTrigger,
                {
                  backgroundColor: resting.background,
                  boxShadow: resting.shadows,
                  transform: [{ translateY: pressed ? 1 : 0 }],
                },
              ]
        }
      >
        {renderTrigger ? (
          ({ pressed }) => renderTrigger(pressed, Boolean(anchor))
        ) : (
          <>
            <Settings2
              color={customized && !rail ? theme.inputText : resting.color}
              size={rail ? 20 : 16}
            />
            {customized ? (
              <View style={[styles.dot, { borderColor: theme.containerBg }]} />
            ) : null}
          </>
        )}
      </Pressable>
      {anchor ? (
        <Modal
          animationType="none"
          navigationBarTranslucent
          onRequestClose={() => setAnchor(null)}
          statusBarTranslucent
          transparent
          visible
        >
          <Pressable
            accessibilityLabel={`Close ${title.toLowerCase()}`}
            accessibilityRole="button"
            onPress={() => setAnchor(null)}
            style={StyleSheet.absoluteFill}
          />
          <Animated.View
            style={[
              styles.panel,
              attached && styles.attached,
              {
                backgroundColor: panel.background,
                borderColor: panel.border,
                boxShadow: panel.shadows,
                opacity: progress,
                right: Math.max(
                  insets.right + EDGE_MARGIN,
                  Math.min(
                    window.width - width - insets.left - EDGE_MARGIN,
                    window.width - (anchor.x + anchor.width)
                  )
                ),
                top,
                maxHeight: bottom - top,
                transform: attached
                  ? undefined
                  : [
                      {
                        scale: progress.interpolate({
                          inputRange: [0, 1],
                          outputRange: [0.95, 1],
                        }),
                      },
                    ],
                transformOrigin: "top right",
                width,
              },
            ]}
          >
            <ScrollView
              showsVerticalScrollIndicator={false}
              bounces={false}
              keyboardShouldPersistTaps="handled"
            >
              {(!attached || customized) && (
                <View style={styles.header}>
                  {!attached && (
                    <Text style={[styles.title, { color: theme.inputText }]}>
                      {title}
                    </Text>
                  )}
                  {customized ? (
                    <Pressable
                      accessibilityRole="button"
                      onPress={onReset}
                      style={[
                        styles.reset,
                        {
                          backgroundColor: chip.background,
                          borderColor: chip.border,
                          boxShadow: chip.shadows,
                        },
                      ]}
                    >
                      <RotateCcw color={theme.dividerText} size={12} />
                      <Text
                        style={[styles.resetText, { color: theme.dividerText }]}
                      >
                        Reset
                      </Text>
                    </Pressable>
                  ) : null}
                </View>
              )}
              {children(() => setAnchor(null))}
            </ScrollView>
          </Animated.View>
        </Modal>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  asmMark: { height: 16, width: 16 },
  attached: {
    borderTopLeftRadius: 0,
    borderTopRightRadius: 0,
    borderBottomLeftRadius: 16,
    borderBottomRightRadius: 16,
    borderTopWidth: 0,
  },
  disabled: { opacity: 0.5 },
  // `bg-primary size-2 ring-2 -top-0.5 -right-0.5`.
  dot: {
    backgroundColor: PRIMARY,
    borderRadius: 6,
    borderWidth: 2,
    height: 12,
    position: "absolute",
    right: -3,
    top: -3,
    width: 12,
  },
  footnote: {
    fontFamily: "SofiaProReg",
    fontSize: 11,
    lineHeight: 14,
    marginTop: 8,
    paddingHorizontal: 4,
  },
  header: {
    flexWrap: "wrap",
    gap: 6,
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "space-between",
    paddingBottom: 8,
    paddingHorizontal: 4,
  },
  legend: { flexShrink: 1, alignItems: "center", flexDirection: "row", gap: 6 },
  legendText: { flexShrink: 1, fontFamily: "SofiaProBold", fontSize: 11 },
  manage: { fontFamily: "SofiaProMed", fontSize: 11, paddingHorizontal: 4 },
  mark: {
    alignItems: "center",
    height: 20,
    justifyContent: "center",
    width: 20,
  },
  // `w-76 p-2.5`, panel-3d, rounded-xl.
  panel: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 10,
    position: "absolute",
  },
  pill: {
    alignItems: "center",
    flexDirection: "row",
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  pillText: { flexShrink: 1, fontFamily: "SofiaProMed", fontSize: 12 },
  pills: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  profiles: {
    borderBottomWidth: 1,
    gap: 8,
    marginBottom: 8,
    paddingBottom: 12,
    paddingHorizontal: 4,
    paddingTop: 4,
  },
  profilesHead: {
    flexWrap: "wrap",
    gap: 6,
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "space-between",
  },
  reset: {
    alignItems: "center",
    borderRadius: 6,
    borderWidth: 1,
    flexDirection: "row",
    gap: 4,
    paddingHorizontal: 6,
    paddingVertical: 4,
  },
  resetText: { fontFamily: "SofiaProBold", fontSize: 11 },
  // `gap-2.5 rounded-xl px-2.5 py-2`.
  row: {
    alignItems: "center",
    borderRadius: 12,
    flexDirection: "row",
    gap: 10,
    justifyContent: "flex-start",
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  rowDescription: { fontFamily: "SofiaProReg", fontSize: 11, lineHeight: 14 },
  rowLabel: { fontFamily: "SofiaProBold", fontSize: 13, lineHeight: 16 },
  rowText: { flex: 1, minWidth: 0 },
  rows: { gap: 6 },
  summary: { fontFamily: "SofiaProReg", fontSize: 11, lineHeight: 14 },
  title: { fontFamily: "SofiaProBold", fontSize: 14 },
  // `icon-btn-3d size-9 rounded-full`.
  railTrigger: { width: 40, height: 40, borderRadius: 20 },
  trigger: {
    alignItems: "center",
    borderRadius: 18,
    height: 36,
    justifyContent: "center",
    width: 36,
  },
});
