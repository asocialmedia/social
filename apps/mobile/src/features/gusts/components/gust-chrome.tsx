// The reel's page chrome from web's client-gusts.tsx, phone layout: the
// Latest / For you tabs with the sliding orange underline (spring 420/34),
// the new-gusts pill (rail glass, up to three avatars, "N new gust(s)",
// ArrowUp), the pull-to-refresh spinner (a rail button whose loader turns
// with the pull and spins while refreshing), and the empty / error states.
import { Image } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import { ArrowUp, Plus } from "lucide-react-native";
import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import type { LayoutRectangle } from "react-native";
import { Animated, Pressable, StyleSheet, Text, View } from "react-native";
import Reanimated, {
  useAnimatedStyle,
  withTiming,
} from "react-native-reanimated";
import type { SharedValue } from "react-native-reanimated";

import avatarPlaceholder from "@/assets/images/avatar-placeholder.png";
import noMediaImage from "@/assets/images/nomedia.png";
import { Spinner3D } from "@/components/feedback/spinner-3d";
import { StatusActionButton } from "@/components/feedback/status-action-button";
import { Gradient3D } from "@/components/surface/gradient-3d";
import { RAIL_BUTTON, themeText } from "@/components/surface/recipes";
import type { FeedPost } from "@/features/feed/lib/feed-types";
import { resolveProfileImageUrl } from "@/features/home/components/profile-utils";
import {
  LOGIN_BUTTON_PRESSED_SHADOWS,
  LOGIN_BUTTON_PRESSED_SHADOWS_LIGHT,
  LOGIN_BUTTON_SHADOWS,
  LOGIN_BUTTON_SHADOWS_LIGHT,
  useAppTheme,
} from "@/theme";

import { failedGustSources, gustSourceRetryCopy } from "../lib/gust-sources";
import type { GustRetrySource } from "../lib/gust-sources";
import type { GustTab } from "../lib/gusts-api";
import { RailButton } from "./rail-button";

const TABS: readonly { label: string; value: GustTab }[] = [
  { label: "Latest", value: "latest" },
  { label: "For you", value: "personalized" },
];
const UNDERLINE_WIDTH = 24;

export function GustTabs({
  active,
  onChange,
}: {
  active: GustTab;
  onChange: (tab: GustTab) => void;
}) {
  const [layouts, setLayouts] = useState<
    Partial<Record<GustTab, LayoutRectangle>>
  >({});
  // oxlint-disable-next-line react/hook-use-state -- single stable Animated.Value created once; no setter is ever needed
  const [slide] = useState(() => new Animated.Value(0));
  const [placed, setPlaced] = useState(false);
  const target = layouts[active];

  useEffect(() => {
    if (!target) {
      return;
    }
    const x = target.x + target.width / 2 - UNDERLINE_WIDTH / 2;
    if (!placed) {
      slide.setValue(x);
      // oxlint-disable-next-line react/set-state-in-effect -- the first measured layout places the underline without animating
      setPlaced(true);
      return;
    }
    const spring = Animated.spring(slide, {
      damping: 34,
      mass: 1,
      stiffness: 420,
      toValue: x,
      useNativeDriver: true,
    });
    spring.start();
    return () => spring.stop();
  }, [placed, slide, target]);

  return (
    <View accessibilityRole="tablist" style={styles.tabs}>
      {TABS.map((tab) => {
        const selected = tab.value === active;
        return (
          <Pressable
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            key={tab.value}
            onLayout={(event) => {
              const { layout } = event.nativeEvent;
              setLayouts((current) => ({ ...current, [tab.value]: layout }));
            }}
            onPress={() => onChange(tab.value)}
            style={styles.tab}
          >
            <Text
              style={[
                styles.tabText,
                selected ? styles.tabTextActive : styles.tabTextIdle,
              ]}
            >
              {tab.label}
            </Text>
          </Pressable>
        );
      })}
      {placed ? (
        <Animated.View
          pointerEvents="none"
          style={[styles.underline, { transform: [{ translateX: slide }] }]}
        >
          <LinearGradient
            colors={["#ff9500", "#e65500"]}
            end={{ x: 0.5, y: 1 }}
            start={{ x: 0.5, y: 0 }}
            style={styles.underlineFill}
          />
        </Animated.View>
      ) : null}
    </View>
  );
}

export function NewGustsPill({
  apiBase,
  items,
  onPress,
}: {
  apiBase: string;
  items: readonly FeedPost[];
  onPress: () => void;
}) {
  // oxlint-disable-next-line react/hook-use-state -- single stable Animated.Value created once; no setter is ever needed
  const [enter] = useState(() => new Animated.Value(0));
  useEffect(() => {
    const spring = Animated.spring(enter, {
      damping: 20,
      stiffness: 260,
      toValue: 1,
      useNativeDriver: true,
    });
    spring.start();
    return () => spring.stop();
  }, [enter]);
  const count = items.length;
  const label = count === 1 ? "1 new gust" : `${count} new gusts`;
  const authors: NonNullable<FeedPost["user"]>[] = [];
  for (const item of items) {
    const author = item.user;
    if (author && !authors.some((entry) => entry.id === author.id)) {
      authors.push(author);
    }
  }
  return (
    <Animated.View
      style={[
        styles.pillFloat,
        {
          opacity: enter,
          transform: [
            {
              translateY: enter.interpolate({
                inputRange: [0, 1],
                outputRange: [-12, 0],
              }),
            },
          ],
        },
      ]}
    >
      <Pressable
        accessibilityLabel={`Show ${label}`}
        accessibilityRole="button"
        onPress={onPress}
      >
        {({ pressed }) => (
          <View style={[styles.pill, pressed && styles.pillPressed]}>
            <View style={styles.stack}>
              {authors.slice(0, 3).map((author, index) => {
                const uri = author.avatarUrl
                  ? resolveProfileImageUrl(author.avatarUrl, apiBase)
                  : null;
                return (
                  <Image
                    contentFit="cover"
                    key={author.id}
                    source={uri ? { uri } : avatarPlaceholder}
                    style={[
                      styles.stackAvatar,
                      index === 0 && styles.stackFirst,
                    ]}
                  />
                );
              })}
            </View>
            <Text style={styles.pillText}>{label}</Text>
            <ArrowUp color={RAIL_BUTTON.color} size={16} />
          </View>
        )}
      </Pressable>
    </Animated.View>
  );
}

function SpinningLoader({ size }: { size: number }) {
  return <Spinner3D size={size} />;
}

// Web's pull indicator: grows to the pull distance under the tabs, with a
// rail button whose loader turns pull x 2 degrees, or spins while the
// refresh runs.
export function PullIndicator({
  distance,
  refreshing,
  top,
}: {
  distance: SharedValue<number>;
  refreshing: boolean;
  top: number;
}) {
  const animated = useAnimatedStyle(() => ({
    opacity: withTiming(refreshing || distance.get() > 0 ? 1 : 0, {
      duration: 100,
    }),
    transform: [
      { translateY: Math.min(refreshing ? 56 : distance.get(), 96) - 44 },
    ],
  }));
  const rotation = useAnimatedStyle(() => ({
    transform: [
      { scale: Math.min(1, 0.8 + distance.get() / 300) },
      { rotate: `${distance.get() * 2}deg` },
    ],
  }));
  return (
    <Reanimated.View
      pointerEvents="none"
      style={[styles.pull, { height: 44, top }, animated]}
    >
      <RailButton accessibilityLabel="Refreshing gusts" size={40}>
        {refreshing ? (
          <SpinningLoader size={20} />
        ) : (
          <Reanimated.View style={rotation}>
            <Spinner3D animating={false} size={20} />
          </Reanimated.View>
        )}
      </RailButton>
    </Reanimated.View>
  );
}

export function PagingSpinner() {
  return (
    <View pointerEvents="none" style={styles.paging}>
      <SpinningLoader size={24} />
    </View>
  );
}

// Web's "No Gusts yet" block (and, native-only, the same block for a load
// that failed after its retries, with a Try again action, plus the sign-in
// prompt shown when a guest opens the account-only For you tab).
export function GustsEmpty({
  children,
  mode,
  onAction,
}: {
  // Rendered under the action: the error state's per-source retries.
  children?: ReactNode;
  mode: "auth" | "empty" | "error" | "focused";
  onAction: () => void;
}) {
  const { isDark } = useAppTheme();
  const text = themeText(isDark);
  let copy: { action: string; body: string; title: string };
  if (mode === "focused") {
    copy = {
      action: "Create a Gust",
      body: "Try another profile or add interests in Network settings.",
      title: "No Gusts match this profile yet",
    };
  } else if (mode === "empty") {
    copy = {
      action: "Create the First Gust",
      body: "Be the first to share a high-energy short-form video clip with the community!",
      title: "No Gusts yet",
    };
  } else if (mode === "auth") {
    copy = {
      action: "Log in",
      body: "Your Gusts feed learns from what you watch, amplify and bookmark.",
      title: "Log in for Gusts made for you",
    };
  } else {
    copy = {
      action: "Try again",
      body: "Gusts hit a snag loading. Check your connection and try again.",
      title: "Gusts hit a snag",
    };
  }
  return (
    <View style={styles.empty}>
      <Image
        accessibilityLabel=""
        contentFit="cover"
        source={noMediaImage}
        style={styles.emptyArt}
      />
      <Text style={[styles.emptyTitle, { color: text.foreground }]}>
        {copy.title}
      </Text>
      <Text style={[styles.emptyBody, { color: text.muted }]}>{copy.body}</Text>
      <Pressable
        accessibilityRole="button"
        onPress={onAction}
        style={styles.emptyAction}
      >
        {({ pressed }) => {
          let shadows = isDark
            ? LOGIN_BUTTON_SHADOWS
            : LOGIN_BUTTON_SHADOWS_LIGHT;
          if (pressed) {
            shadows = isDark
              ? LOGIN_BUTTON_PRESSED_SHADOWS
              : LOGIN_BUTTON_PRESSED_SHADOWS_LIGHT;
          }
          return (
            <Gradient3D
              colors={pressed ? ["#e65500", "#d44a00"] : ["#ff9500", "#e65500"]}
              radius={8}
              shadows={shadows}
              style={[styles.emptyButton, pressed && styles.pressed]}
            >
              {mode === "empty" || mode === "focused" ? (
                <Plus color="#ffffff" size={16} />
              ) : null}
              <Text style={styles.emptyButtonText}>{copy.action}</Text>
            </Gradient3D>
          );
        }}
      </Pressable>
      {children}
    </View>
  );
}

// Web's GustSourceRetries: one compact notice per failed source, each with
// its own "Retry <source> videos" button, so a healthy peer stays usable.
// "video" sits on the playing reel (rail glass, white text); "panel" sits
// on the themed error surface.
export function GustSourceRetries({
  sources,
  tone,
}: {
  sources: readonly GustRetrySource[];
  tone: "panel" | "video";
}) {
  const { isDark } = useAppTheme();
  const text = themeText(isDark);
  const failed = failedGustSources(sources);
  if (failed.length === 0) {
    return null;
  }
  const onVideo = tone === "video";
  return (
    <View style={styles.retries}>
      {failed.map((source) => {
        const copy = gustSourceRetryCopy(source.label);
        return (
          <View
            key={source.label}
            style={[
              styles.retryCard,
              onVideo && {
                backgroundColor: RAIL_BUTTON.background,
                boxShadow: RAIL_BUTTON.shadows,
              },
            ]}
          >
            <Text
              style={[
                styles.retryMessage,
                { color: onVideo ? RAIL_BUTTON.color : text.muted },
              ]}
            >
              {copy.message}
            </Text>
            <StatusActionButton
              disabled={source.isFetching}
              label={copy.action}
              onPress={source.handleRetry}
            />
          </View>
        );
      })}
    </View>
  );
}

const TAB_SHADOW = {
  ...({ textShadow: "0 1px 4px rgba(0, 0, 0, 0.6)" } as Record<string, string>),
} as const;

const styles = StyleSheet.create({
  empty: {
    alignItems: "center",
    flex: 1,
    justifyContent: "center",
    paddingHorizontal: 32,
  },
  emptyAction: {
    marginTop: 20,
  },
  emptyArt: {
    borderRadius: 9999,
    height: 128,
    marginBottom: 16,
    opacity: 0.8,
    width: 128,
  },
  emptyBody: {
    fontFamily: "SofiaProReg",
    fontSize: 14,
    fontWeight: "normal",
    marginTop: 4,
    maxWidth: 384,
    textAlign: "center",
  },
  emptyButton: {
    flexDirection: "row",
    gap: 8,
    height: 40,
    paddingHorizontal: 16,
  },
  emptyButtonText: {
    color: "#ffffff",
    fontFamily: "SofiaProBold",
    fontSize: 14,
    fontWeight: "normal",
  },
  emptyTitle: {
    fontFamily: "SofiaProBold",
    fontSize: 20,
    fontWeight: "normal",
  },
  paging: {
    alignItems: "center",
    bottom: 40,
    left: 0,
    position: "absolute",
    right: 0,
    zIndex: 30,
  },
  pill: {
    alignItems: "center",
    backgroundColor: RAIL_BUTTON.background,
    borderRadius: 9999,
    boxShadow: RAIL_BUTTON.shadows,
    flexDirection: "row",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  pillFloat: {
    alignItems: "center",
  },
  pillPressed: {
    transform: [{ scale: 0.95 }],
  },
  pillText: {
    color: RAIL_BUTTON.color,
    fontFamily: "SofiaProMed",
    fontSize: 14,
    fontWeight: "normal",
  },
  pressed: {
    transform: [{ translateY: 1 }],
  },
  pull: {
    alignItems: "center",
    justifyContent: "flex-start",
    left: 0,
    overflow: "hidden",
    paddingTop: 4,
    position: "absolute",
    right: 0,
    zIndex: 20,
  },
  retries: {
    alignItems: "center",
    gap: 12,
    marginTop: 20,
    paddingHorizontal: 16,
    width: "100%",
  },
  retryCard: {
    alignItems: "center",
    borderRadius: 16,
    gap: 10,
    maxWidth: 384,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  retryMessage: {
    fontFamily: "SofiaProReg",
    fontSize: 13,
    textAlign: "center",
  },
  stack: {
    flexDirection: "row",
  },
  stackAvatar: {
    borderColor: "#171717",
    borderRadius: 9999,
    borderWidth: 2,
    height: 24,
    marginLeft: -8,
    width: 24,
  },
  stackFirst: {
    marginLeft: 0,
  },
  tab: {
    paddingBottom: 8,
    paddingHorizontal: 12,
    paddingTop: 6,
  },
  tabText: {
    ...TAB_SHADOW,
    color: "#ffffff",
    fontSize: 14,
    fontWeight: "normal",
  },
  tabTextActive: {
    fontFamily: "SofiaProBold",
  },
  tabTextIdle: {
    color: "rgba(255, 255, 255, 0.7)",
    fontFamily: "SofiaProMed",
  },
  tabs: {
    alignItems: "center",
    flexDirection: "row",
    gap: 8,
  },
  underline: {
    bottom: 2,
    height: 4,
    left: 0,
    position: "absolute",
    width: UNDERLINE_WIDTH,
  },
  underlineFill: {
    borderRadius: 9999,
    flex: 1,
  },
});
