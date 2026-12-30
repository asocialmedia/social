import {
  discoveryFeedOptions,
  discoveryFeedPress,
  discoveryMenuMotion,
  followingFleetAvatars,
  homeFeedTabs,
} from "@asm/ui/lib/home-feed-controls";
import type { DiscoveryFleetFeed } from "@asm/ui/lib/home-feed-controls";
import { ChevronDown, Flame, Sparkles } from "lucide-react-native";
import type { LucideProps } from "lucide-react-native";
import { useEffect, useRef, useState } from "react";
import type { ViewInstance } from "react-native";
import {
  Modal,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

import { UserAvatar } from "@/components/avatar/user-avatar";
import { panel3d } from "@/components/surface/recipes";
import { SidebarButton } from "@/components/surface/sidebar-button";
import { authClient } from "@/features/auth/lib/auth-client";
import { FeedTabs } from "@/features/feed/components/feed-tabs";
import type { MenuAnchor } from "@/features/feed/components/more-menu";
import { PostMenuRow } from "@/features/feed/components/post-menu-row";
import { feedCache } from "@/features/feed/state/feed-store";
import type { HomeTab } from "@/features/feed/state/tab-store";
import { discoveryMenuLayout } from "@/features/home/lib/discovery-menu-layout";
import {
  HEADER_ACTION_SIZE,
  HEADER_HORIZONTAL_PADDING,
} from "@/features/home/lib/header-layout";
import { fetchProfileUserList } from "@/features/profile/lib/profile-api";
import { getApiBaseUrl } from "@/lib/network/api-env";
import { BRAND_COLORS, useAppTheme } from "@/theme";

function FilledSparkles(props: LucideProps) {
  return <Sparkles {...props} fill={props.color ?? "currentColor"} />;
}

function FilledFlame(props: LucideProps) {
  return <Flame {...props} fill={props.color ?? "currentColor"} />;
}

function DiscoveryMenu({
  anchor,
  discovery,
  onChange,
  onClose,
}: {
  anchor: MenuAnchor;
  discovery: DiscoveryFleetFeed;
  onChange: (feed: DiscoveryFleetFeed) => void;
  onClose: () => void;
}) {
  const { theme, isDark } = useAppTheme();
  const window = useWindowDimensions();
  const panel = panel3d(isDark);
  const { current, alternative } = discoveryFeedOptions(discovery);
  const CurrentIcon =
    discovery === "personalized" ? FilledSparkles : FilledFlame;
  const AlternativeIcon =
    discovery === "personalized" ? FilledFlame : FilledSparkles;
  const layout = discoveryMenuLayout(anchor, window.width);
  const reduced = useReducedMotion();
  const progress = useSharedValue(reduced ? 1 : 0);
  const closing = useRef(false);
  useEffect(() => {
    if (!reduced) {
      const { durationMs, ease } = discoveryMenuMotion.open;
      progress.set(
        withTiming(1, { duration: durationMs, easing: Easing.bezier(...ease) })
      );
    }
  }, [progress, reduced]);
  const extraHeight = layout.rowHeight + 6 + StyleSheet.hairlineWidth;
  const surface = useAnimatedStyle(() => ({
    height: layout.rowHeight + extraHeight * progress.get(),
    opacity: progress.get(),
  }));
  const chevron = useAnimatedStyle(() => ({
    transform: [{ rotate: `${180 * progress.get()}deg` }],
  }));

  const dismiss = (next?: DiscoveryFleetFeed) => {
    if (closing.current) {
      return;
    }
    closing.current = true;
    const finish = () => {
      onClose();
      if (next) {
        onChange(next);
      }
    };
    if (reduced) {
      finish();
      return;
    }
    const { durationMs, ease } = discoveryMenuMotion.close;
    progress.set(
      withTiming(
        0,
        { duration: durationMs, easing: Easing.bezier(...ease) },
        (finished) => {
          if (finished) {
            scheduleOnRN(finish);
          }
        }
      )
    );
  };
  return (
    <Modal
      animationType="none"
      navigationBarTranslucent
      onRequestClose={() => dismiss()}
      statusBarTranslucent
      transparent
      visible
    >
      <Pressable
        accessibilityLabel="Close menu"
        onPress={() => dismiss()}
        style={StyleSheet.absoluteFill}
      />
      <Animated.View
        accessibilityRole="menu"
        style={[
          styles.menu,
          surface,
          {
            backgroundColor: panel.background,
            borderColor: panel.border,
            boxShadow: panel.shadows,
            left: layout.left,
            top: layout.top,
            width: layout.width,
          },
        ]}
      >
        <Pressable
          accessibilityLabel={`${current.label}, close feed menu`}
          accessibilityRole="button"
          onPress={() => dismiss()}
          style={[styles.current, { height: layout.headerHeight }]}
        >
          <CurrentIcon color={BRAND_COLORS.primary} size={16} />
          <View style={styles.label}>
            <Text
              style={{
                color: theme.inputText,
                fontFamily: "SofiaProBold",
                fontSize: 14,
              }}
            >
              {current.label}
            </Text>
            <Animated.View style={chevron}>
              <ChevronDown color={theme.inputText} size={14} />
            </Animated.View>
          </View>
        </Pressable>
        <View
          style={[styles.separator, { backgroundColor: theme.dividerLine }]}
        />
        <View style={[styles.alternative, { height: layout.rowHeight }]}>
          <PostMenuRow
            icon={AlternativeIcon}
            label={alternative.label}
            onPress={() => dismiss(alternative.value)}
          />
        </View>
      </Animated.View>
    </Modal>
  );
}

const peopleCache = new Map<
  string,
  {
    fetchedAt: number;
    people: Awaited<ReturnType<typeof fetchProfileUserList>>;
  }
>();

function FollowingAvatar({
  person,
  index,
}: {
  person: ReturnType<typeof followingFleetAvatars>[number];
  index: number;
}) {
  const reducedMotion = useReducedMotion();
  const progress = useSharedValue(0);
  useEffect(() => {
    progress.set(withTiming(1, { duration: 180 + index * 35 }));
  }, [index, progress]);
  const animatedStyle = useAnimatedStyle(() => ({
    opacity: progress.get(),
    transform: [{ translateY: reducedMotion ? 0 : (1 - progress.get()) * 6 }],
  }));
  return (
    <Animated.View
      testID={`home-following-avatar-${person.id}`}
      style={[{ marginLeft: index ? -9 : 0, zIndex: 3 - index }, animatedStyle]}
    >
      <UserAvatar
        radius={6}
        size={22}
        seed={person.id}
        url={person.avatarUrl}
      />
    </Animated.View>
  );
}

function FollowingAvatars({ userId }: { userId: string }) {
  const apiBase = getApiBaseUrl();
  const key = `${apiBase}:${userId}`;
  const [people, setPeople] = useState(
    () => peopleCache.get(key)?.people ?? []
  );
  const [, update] = useState(0);
  useEffect(
    () =>
      feedCache.subscribe((changed) => {
        if (!changed || changed.has(`following:${userId}`)) {
          update((value) => value + 1);
        }
      }),
    [userId]
  );
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const cached = peopleCache.get(key);
        const next =
          cached && Date.now() - cached.fetchedAt < 60_000
            ? cached.people
            : await fetchProfileUserList(userId, "following", {
                apiBase,
                cookie: await authClient.getCookie(),
              });
        if (!cancelled) {
          peopleCache.set(key, { fetchedAt: Date.now(), people: next });
          if (peopleCache.size > 4) {
            peopleCache.delete(peopleCache.keys().next().value ?? "");
          }
          setPeople(next);
        }
      } catch {
        // Cached avatars remain usable while the network is unavailable.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [apiBase, key, userId]);
  const avatars = followingFleetAvatars(
    feedCache.get(`following:${userId}`).pages.flat(),
    people
  );
  return (
    <View style={styles.stack} pointerEvents="none">
      {avatars.map((person, index) => (
        <FollowingAvatar key={person.id} person={person} index={index} />
      ))}
    </View>
  );
}

export function HomeFeedControls({
  active,
  discovery,
  onChange,
  onOpenSidebar,
  userId,
}: {
  active: HomeTab;
  discovery: DiscoveryFleetFeed;
  onChange: (tab: HomeTab) => void;
  onOpenSidebar: () => void;
  userId?: string;
}) {
  const { theme } = useAppTheme();
  const trigger = useRef<ViewInstance>(null);
  const [anchor, setAnchor] = useState<MenuAnchor | null>(null);
  const [discoveryLabelX, setDiscoveryLabelX] = useState(0);
  const [discoveryTextLayouts, setDiscoveryTextLayouts] = useState<
    Partial<Record<DiscoveryFleetFeed, { x: number; width: number }>>
  >({});
  const discoveryText = discoveryTextLayouts[discovery];
  const tabs = homeFeedTabs(discovery);
  return (
    // Mirror the Search column on the left to keep the tabs centered.
    <View
      renderToHardwareTextureAndroid
      style={[
        styles.row,
        {
          backgroundColor: theme.containerBg,
          borderBottomColor: theme.cardBorder,
        },
      ]}
    >
      <View style={styles.side} />
      <View collapsable={false} style={styles.tabs}>
        <FeedTabs<HomeTab>
          active={active}
          bordered={false}
          tabs={tabs}
          onPressActive
          indicatorLabelLayout={(tab) => {
            if (tab.value !== discovery) {
              return;
            }
            if (!discoveryText) {
              return null;
            }
            return {
              width: discoveryText.width,
              x: discoveryLabelX + discoveryText.x,
            };
          }}
          indicatorWidth={(tab, width) => {
            if (tab.value === discovery) {
              return width * 0.6;
            }
            return tab.value === "following" ? Math.max(48, width * 0.6) : 24;
          }}
          onChange={(value) => {
            if (value === discovery) {
              const action = discoveryFeedPress(active, discovery);
              if (action.type === "navigate") {
                onChange(action.feed);
                return;
              }
              trigger.current?.measureInWindow((x, y, width, height) =>
                setAnchor({ height, width, x, y })
              );
            } else {
              onChange(value);
            }
          }}
          renderLabel={(tab, selected) => (
            <View
              ref={tab.value === discovery ? trigger : undefined}
              onLayout={(event) => {
                if (tab.value === discovery) {
                  setDiscoveryLabelX(event.nativeEvent.layout.x);
                }
              }}
              style={styles.label}
            >
              <Text
                testID={
                  tab.value === discovery ? "home-discovery-label" : undefined
                }
                onLayout={(event) => {
                  if (tab.value !== discovery) {
                    return;
                  }
                  const { width, x } = event.nativeEvent.layout;
                  setDiscoveryTextLayouts((current) =>
                    current[discovery]?.width === width &&
                    current[discovery]?.x === x
                      ? current
                      : { ...current, [discovery]: { width, x } }
                  );
                }}
                style={{
                  color: selected ? theme.inputText : theme.dividerText,
                  fontFamily: selected ? "SofiaProBold" : "SofiaProMed",
                  fontSize: 14,
                }}
              >
                {tab.label}
              </Text>
              {tab.value === discovery ? (
                <ChevronDown
                  color={selected ? theme.inputText : theme.dividerText}
                  size={14}
                />
              ) : null}
              {tab.value === "following" && selected && userId ? (
                <FollowingAvatars key={userId} userId={userId} />
              ) : null}
            </View>
          )}
        />
      </View>
      <View style={styles.side}>
        <SidebarButton
          accessibilityLabel="Home sidebar"
          size={HEADER_ACTION_SIZE}
          onPress={onOpenSidebar}
        />
      </View>
      {anchor && active === discovery ? (
        <DiscoveryMenu
          anchor={anchor}
          discovery={discovery}
          onClose={() => setAnchor(null)}
          onChange={onChange}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  alternative: { margin: 3 },
  current: {
    alignItems: "center",
    flexDirection: "row",
    gap: 12,
    paddingHorizontal: 11,
  },
  menu: {
    borderRadius: 16,
    borderWidth: 1,
    position: "absolute",
    overflow: "hidden",
  },
  separator: { height: StyleSheet.hairlineWidth, marginHorizontal: 10 },
  label: { alignItems: "center", flexDirection: "row", gap: 5 },
  // The home composer slides under this row, so it is lifted and filled like
  // FeedTabs' strip (zIndex only; elevation would draw a shadow on Android).
  row: {
    alignItems: "center",
    borderBottomWidth: 1,
    flexDirection: "row",
    paddingHorizontal: HEADER_HORIZONTAL_PADDING,
    position: "relative",
    zIndex: 10,
  },
  // Leave space for the ring and hit slop outside the raised tab strip.
  side: { alignItems: "flex-end", width: HEADER_ACTION_SIZE + 6 },
  tabs: { flex: 1, minWidth: 0 },
  stack: { flexDirection: "row", marginLeft: 3 },
});
