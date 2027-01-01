// 1:1 native port of web MobileBottomNav
// (components/layouts/navigation/mobile/mobile-bottom-nav). Floating
// centered dock: three icon-only 40px tabs a side split by the 56px orange
// compose circle that breaks the pill's edges, panel-3d surface, active
// tabs in the sidebar's pill-nav-active treatment (light and dark tokens), unread badge on
// Messages, and a scroll-down hide that slides the dock below the fold. The
// dock always sits at the bottom edge; guests see the login banner docked
// directly above it, like web (the banner measures this dock's height).
//
// Wiring notes: active state reads expo-router's pathname; auth-gated tabs send guests to
// login like web's goToLogin; every tab has a native screen behind it, and
// the centre action opens the post composer. The
// hide signal is the shared feed scroll store, so the dock moves in lockstep
// with the top bar. The pending-navigation spinner has no expo-router
// equivalent (navigation is instant), so tabs always show their icon.
import { LinearGradient } from "expo-linear-gradient";
import type { Href } from "expo-router";
import { usePathname, useRouter, useIsFocused } from "expo-router";
import {
  Clapperboard,
  Compass,
  Home,
  MessagesSquare,
  Globe,
  Users,
} from "lucide-react-native";
import { useEffect, useState, useRef } from "react";
import type { ComponentType } from "react";
import {
  Animated,
  useWindowDimensions,
  Easing,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useReducedMotion } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Path, Svg } from "react-native-svg";

import { Gradient3D } from "@/components/surface/gradient-3d";
import {
  NAV_ACTIVE_DARK,
  NAV_PRESSED_DARK,
  NAV_ACTIVE_LIGHT,
} from "@/components/surface/navigation-pill";
import { useSessionContext } from "@/features/auth/state/session";
import { openPostComposer } from "@/features/composer/state/open-post-composer";
import { subscribeHeaderVisibility } from "@/features/feed/lib/header-visibility";
import { requestFeedTop } from "@/features/feed/state/feed-store";
import { dockTabState } from "@/features/home/lib/dock-navigation";
import { useUnreadMessageCount } from "@/features/messages/state/use-unread-message-count";
import { haptic } from "@/lib/interaction/haptics";
import { mobileMark } from "@/lib/lifecycle/mobile-performance";
import {
  APPLE_PANEL_SHADOWS,
  APPLE_PANEL_SHADOWS_DARK,
  useAppTheme,
} from "@/theme";

// The typed router's href, not a bare string. The dock pushes these straight
// into `router.push`, and a plain `string` forced an `as "/"` cast at the call
// site, which is exactly what let a href no route matched (the old "/messages")
// ship without a type error and dead-end on the not-found screen.
interface MobileNavItem {
  href: Href;
  icon: ComponentType<{ color?: string; size?: number }>;
  label: string;
  requiresAuth?: boolean;
}

// Three destinations a side, split by the centre compose action. Bookmarks
// and Settings are intentionally absent - both live in the mobile profile
// menu in the top bar, exactly like web.
const LEFT_ITEMS: MobileNavItem[] = [
  { href: "/", icon: Home, label: "Home" },
  { href: "/gusts", icon: Clapperboard, label: "Gusts" },
  { href: "/discover", icon: Compass, label: "Explore" },
];

const RIGHT_ITEMS: MobileNavItem[] = [
  {
    href: "/messages",
    icon: MessagesSquare,
    label: "Messages",
    requiresAuth: true,
  },
  { href: "/world", icon: Globe, label: "World" },
  { href: "/communities", icon: Users, label: "Communities" },
];

export {
  NAV_ACTIVE_DARK,
  NAV_ACTIVE_LIGHT,
} from "@/components/surface/navigation-pill";

// `.pill-3d-hover:hover`, shown while an inactive tab is pressed (touch has
// no hover, so the press is the moment web's hover treatment reads as).
const NAV_PRESSED_LIGHT = {
  color: "#1c1f26",
  shadows:
    "inset 0 0 0 1px rgba(255, 255, 255, 0.7), inset 0 1.5px 2px rgba(255, 255, 255, 0.9), 0 0 0 1px rgba(0, 0, 0, 0.08), 0 1px 1px rgba(0, 0, 0, 0.05), 0 2px 4px rgba(0, 0, 0, 0.06)",
  tint: ["#e4e7ec", "#c6ccd5"],
} as const;
// `.panel-3d`: the dock floats, so it takes the floating-surface recipe on
// hsl(var(--background-alt)) (light 220 14% 96%, dark 0 0% 9%), not the
// in-page card. The recipe's shadows match `.apple-panel` exactly.
const DOCK_PANEL_LIGHT = {
  background: "#f3f4f6",
  border: "rgba(0, 0, 0, 0.12)",
  shadows: APPLE_PANEL_SHADOWS,
} as const;
const DOCK_PANEL_DARK = {
  background: "#171717",
  border: "rgba(255, 255, 255, 0.12)",
  shadows: APPLE_PANEL_SHADOWS_DARK,
} as const;

// Centre compose action: web's `.follow-btn-3d`, light + dark.
const FOLLOW_BTN_SHADOWS =
  "inset 0 0 0 1px rgba(255, 255, 255, 0.4), inset 0 1.5px 2px rgba(255, 255, 255, 0.6), 0 0 0 1px rgba(170, 60, 0, 0.45), 0 1px 1px rgba(0, 0, 0, 0.08), 0 2px 4px rgba(0, 0, 0, 0.1)";
const FOLLOW_BTN_SHADOWS_DARK =
  "inset 0 0 0 1px rgba(255, 255, 255, 0.25), inset 0 1.5px 2px rgba(255, 255, 255, 0.5), 0 0 0 1px rgba(170, 60, 0, 0.95), 0 1px 1px rgba(255, 255, 255, 0.4), 0 3px 5px rgba(0, 0, 0, 0.12)";

const UNREAD_SHADOWS =
  "inset 0 0 0 1px rgba(255, 255, 255, 0.25), 0 1px 2px rgba(0, 0, 0, 0.2)";

// A filled plus, not lucide's stroke-only Plus: the centre action is the one
// solid glyph in the dock, so it is a real filled path.
function FilledPlus() {
  return (
    <Svg height={24} viewBox="0 0 24 24" width={24}>
      <Path d="M14 4h-4v6H4v4h6v6h4v-6h6v-4h-6z" fill="#ffffff" />
    </Svg>
  );
}

async function warmWorldTab(viewer: string) {
  const { warmWorld } = await import("@/features/world/use-world-pages");
  await warmWorld(viewer);
}

// Mirror the latest scroll-hide state so a returning dock resyncs immediately
// instead of waking up stuck hidden after another route reset the header.
let latestHeaderHidden = false;
subscribeHeaderVisibility((isHidden) => {
  latestHeaderHidden = isHidden;
});

const DOCK_DISPATCH_COOLDOWN_MS = 350;

function DockTab({
  active,
  overVideo,
  badge,
  disabled,
  icon: Icon,
  label,
  onPress,
  onPressIn,
}: {
  active: boolean;
  overVideo: boolean;
  badge?: number;
  disabled?: boolean;
  icon: MobileNavItem["icon"];
  label: string;
  onPress?: () => void;
  onPressIn?: () => void;
}) {
  const { isDark: themeDark, theme } = useAppTheme();
  const isDark = overVideo || themeDark;
  const activeTone = isDark ? NAV_ACTIVE_DARK : NAV_ACTIVE_LIGHT;
  const pressedTone = isDark ? NAV_PRESSED_DARK : NAV_PRESSED_LIGHT;
  const panel = isDark ? DOCK_PANEL_DARK : DOCK_PANEL_LIGHT;
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{ disabled: disabled ?? false, selected: active }}
      accessibilityHint={
        badge && badge > 0
          ? `${badge} unread message${badge === 1 ? "" : "s"}`
          : undefined
      }
      disabled={disabled}
      hitSlop={4}
      onPressIn={onPressIn}
      onPress={() => {
        if (!active) {
          haptic();
        }
        onPress?.();
      }}
      style={styles.tab}
    >
      {({ pressed }) => {
        const showPressed = !active && pressed && !disabled;
        let tone: typeof activeTone | typeof pressedTone | null = null;
        if (active) {
          tone = activeTone;
        } else if (showPressed) {
          tone = pressedTone;
        }
        // Inactive tabs read `text-muted-foreground`.
        const idleColor = overVideo
          ? "rgba(255,255,255,0.85)"
          : theme.dividerText;
        const iconColor = tone ? tone.color : idleColor;
        return (
          <View style={[styles.tabInner, disabled && styles.tabDisabled]}>
            {/* Gradient3D keeps the recipe's inset lip above the tint and
                renders the outer hairline border via boxShadow at radius 12,
                preventing Android React Native from drawing a square border. */}
            {tone ? (
              <Gradient3D
                colors={tone.tint}
                radius={12}
                shadows={tone.shadows}
                style={styles.tabTint}
              />
            ) : null}
            <Icon color={iconColor} size={20} />
            {badge !== undefined && badge > 0 ? (
              <View
                accessibilityElementsHidden
                importantForAccessibility="no-hide-descendants"
                style={[styles.badge, { borderColor: panel.background }]}
              >
                <LinearGradient
                  colors={["#ff9500", "#e65500"]}
                  end={{ x: 0.5, y: 1 }}
                  start={{ x: 0.5, y: 0 }}
                  style={[styles.badgeGradient, { boxShadow: UNREAD_SHADOWS }]}
                >
                  <Text style={styles.badgeText}>
                    {badge > 99 ? "99+" : badge}
                  </Text>
                </LinearGradient>
              </View>
            ) : null}
          </View>
        );
      }}
    </Pressable>
  );
}

export function MobileBottomNav({
  bottomOffset = 0,
  overVideo = false,
  hidden: hiddenOverride,
  onHeightChange,
  onHiddenChange,
  sidebar = false,
  onNavigate,
}: {
  // Extra lift above the bottom edge. Guests keep this at 0: the dock sits
  // at the bottom edge and the login banner docks above it, like web.
  bottomOffset?: number;
  overVideo?: boolean;
  sidebar?: boolean;
  onNavigate?: () => void;
  // A screen with its own scroll container may pass the same hide signal
  // that drives its top bar, like web's hiddenOverride.
  hidden?: boolean;
  // Reports the dock panel height so a screen can lift the guest banner
  // above the dock (web docks the banner on top of the bottom nav).
  onHeightChange?: (height: number) => void;
  // Reports the scroll-hide state so the guest banner can drop back to the
  // bottom edge while the dock is hidden instead of floating over a gap.
  onHiddenChange?: (hidden: boolean) => void;
}) {
  const reduceMotion = useReducedMotion();
  const { width } = useWindowDimensions();
  const compact = width < 360;
  const unreadCount = useUnreadMessageCount();
  const { isDark: themeDark } = useAppTheme();
  const isDark = overVideo || themeDark;
  const router = useRouter();
  const pathname = usePathname();
  const focused = useIsFocused();
  const dispatchedAt = useRef(-Infinity);
  useEffect(() => {
    if (focused) {
      dispatchedAt.current = -Infinity;
    }
  }, [focused]);
  const insets = useSafeAreaInsets();
  const { user } = useSessionContext();
  const isLoggedIn = Boolean(user);
  const [scrollHidden, setScrollHidden] = useState(() => latestHeaderHidden);
  const [prevFocused, setPrevFocused] = useState(focused);
  if (prevFocused !== focused) {
    setPrevFocused(focused);
    if (focused && scrollHidden !== latestHeaderHidden) {
      setScrollHidden(latestHeaderHidden);
    }
  }
  const [dockHeight, setDockHeight] = useState(56);
  // oxlint-disable-next-line react/hook-use-state -- single stable Animated.Value created once; no setter is ever needed
  const [slide] = useState(() => new Animated.Value(sidebar ? 1 : 0));

  useEffect(() => {
    if (!focused) {
      return;
    }
    return subscribeHeaderVisibility((isHidden) => setScrollHidden(isHidden));
  }, [focused]);

  const hidden = hiddenOverride ?? scrollHidden;
  const sidebarTravel = reduceMotion ? 0 : 28;
  const motionDuration = sidebar ? 240 : 220;
  const reducedDuration = sidebar ? 100 : 0;
  const duration = reduceMotion ? reducedDuration : motionDuration;
  const [prevHidden, setPrevHidden] = useState(hidden);
  const [animating, setAnimating] = useState(
    () => sidebar && !hidden && duration > 0
  );
  if (prevHidden !== hidden) {
    setPrevHidden(hidden);
    if (duration > 0 && !animating) {
      setAnimating(true);
    } else if (duration === 0 && animating) {
      setAnimating(false);
    }
  }
  const dockPanel = isDark ? DOCK_PANEL_DARK : DOCK_PANEL_LIGHT;

  useEffect(() => {
    onHeightChange?.(dockHeight);
  }, [dockHeight, onHeightChange]);

  useEffect(() => {
    onHiddenChange?.(hidden);
  }, [hidden, onHiddenChange]);

  useEffect(() => {
    // Same 220ms ease-out-cubic as the top bar (and the guest banner's lift
    // in HomeScreen / PostDetailScreen), kicked off on the same hide flip,
    // so the bar, the feed follow, the banner and the dock glide as one.
    const travel = Animated.timing(slide, {
      duration,
      easing:
        sidebar && hidden ? Easing.in(Easing.cubic) : Easing.out(Easing.cubic),
      isInteraction: false,
      toValue: hidden ? 1 : 0,
      useNativeDriver: Platform.OS !== "web",
    });
    travel.start(({ finished }) => {
      if (finished) {
        setAnimating(false);
      }
    });
    return () => {
      travel.stop();
    };
  }, [hidden, slide, sidebar, duration]);

  const canDispatchNavigation = () => {
    if (!focused) {
      return false;
    }
    const now = performance.now();
    if (now - dispatchedAt.current < DOCK_DISPATCH_COOLDOWN_MS) {
      return false;
    }
    dispatchedAt.current = now;
    return true;
  };

  const goToLogin = () => {
    if (!canDispatchNavigation()) {
      return;
    }
    onNavigate?.();
    router.push("/(auth)/login");
  };

  // A thread keeps its tab lit, so the check is a prefix match rather than an
  // equality one: /messages/<id> is still the Messages tab.
  const tabState = (item: MobileNavItem) =>
    dockTabState(
      pathname,
      typeof item.href === "string" ? item.href : item.href.pathname,
      item.requiresAuth === true,
      isLoggedIn
    );

  const renderTab = (item: MobileNavItem) => {
    const state = tabState(item);
    if (state.requiresLogin) {
      return (
        <DockTab
          overVideo={overVideo}
          active={state.selected}
          badge={item.href === "/messages" ? unreadCount : undefined}
          icon={item.icon}
          // Labels are unique per tab and always strings; the typed href's
          // object arm is not a valid React key.
          key={item.label}
          label={item.label}
          onPress={goToLogin}
        />
      );
    }
    return (
      <DockTab
        overVideo={overVideo}
        active={state.selected}
        badge={item.href === "/messages" ? unreadCount : undefined}
        icon={item.icon}
        key={item.label}
        label={item.label}
        onPressIn={
          item.href === "/world" && !state.selected
            ? () => {
                if (!focused) {
                  return;
                }
                void warmWorldTab(user?.id ?? "").catch(() => null);
              }
            : undefined
        }
        onPress={() => {
          if (!focused) {
            return;
          }
          if (!state.selected) {
            if (!canDispatchNavigation()) {
              return;
            }
            mobileMark("dock.dispatch", { target: item.label });
          }
          onNavigate?.();
          if (!state.selected) {
            if (item.href === "/") {
              router.dismissTo("/");
            } else {
              router.navigate(item.href);
            }
            return;
          }
          // Web's reselectFeedNavigation: tapping the tab you are already on
          // takes the visible feed back to the top. Home and Gusts react
          // (web skips Gusts only while ?id= scopes it to one gust); other
          // roots keep their thread, so a Messages thread stays put.
          if (pathname === "/" && item.href === "/") {
            haptic();
            requestFeedTop("home");
            return;
          }
          if (pathname === "/gusts" && item.href === "/gusts") {
            haptic();
            requestFeedTop("gusts");
          }
        }}
      />
    );
  };

  const openCamera = () => {
    if (!isLoggedIn) {
      goToLogin();
      return;
    }
    if (!canDispatchNavigation()) {
      return;
    }
    onNavigate?.();
    // Web: tap always opens the camera; only the hold is community-aware.
    haptic();
    router.navigate("/camera");
  };
  const handleComposeLongPress = () => {
    if (!isLoggedIn) {
      goToLogin();
      return;
    }
    if (!canDispatchNavigation()) {
      return;
    }
    onNavigate?.();
    openPostComposer();
  };

  return (
    <View
      style={[
        styles.dock,
        {
          bottom: bottomOffset + insets.bottom + 12 - DOCK_BLEED,
          pointerEvents: "box-none",
        },
      ]}
    >
      <Animated.View
        accessibilityElementsHidden={hidden}
        importantForAccessibility={hidden ? "no-hide-descendants" : "auto"}
        pointerEvents={hidden ? "none" : "box-none"}
        renderToHardwareTextureAndroid={
          animating || (focused && !sidebar && !hidden && !overVideo)
        }
        onLayout={(event) => {
          setDockHeight(event.nativeEvent.layout.height - 2 * DOCK_BLEED);
        }}
        style={{
          padding: DOCK_BLEED,
          opacity: slide.interpolate({
            inputRange: [0, 1],
            outputRange: [1, 0],
          }),
          transform: [
            {
              scale: slide.interpolate({
                inputRange: [0, 1],
                outputRange: [1, sidebar && !reduceMotion ? 0.96 : 1],
              }),
            },
            {
              translateY: slide.interpolate({
                inputRange: [0, 1],
                outputRange: [0, sidebar ? sidebarTravel : dockHeight + 16],
              }),
            },
          ],
        }}
      >
        <View style={[styles.controls, compact && { gap: 0 }]}>
          <View
            pointerEvents="none"
            style={[
              styles.panel,
              {
                backgroundColor: overVideo
                  ? "rgba(23,23,23,0.86)"
                  : dockPanel.background,
                borderColor: dockPanel.border,
                boxShadow: dockPanel.shadows,
              },
            ]}
          />
          <View style={[styles.side, compact && { gap: 0 }]}>
            {LEFT_ITEMS.map(renderTab)}
          </View>
          <Pressable
            accessibilityHint="Tap for camera, hold for text post"
            accessibilityLabel="Create Post"
            accessibilityRole="button"
            delayLongPress={450}
            hitSlop={6}
            onLongPress={handleComposeLongPress}
            onPress={openCamera}
          >
            {({ pressed }) => (
              // Gradient3D keeps follow-btn-3d's dual border: the white inner
              // lip over the gradient plus the dark-orange outer ring.
              <Gradient3D
                colors={["#ff9500", "#e65500"]}
                shadows={isDark ? FOLLOW_BTN_SHADOWS_DARK : FOLLOW_BTN_SHADOWS}
                style={[styles.compose, pressed && styles.pressedShift]}
              >
                <FilledPlus />
              </Gradient3D>
            )}
          </Pressable>
          <View style={[styles.side, compact && { gap: 0 }]}>
            {RIGHT_ITEMS.map(renderTab)}
          </View>
        </View>
      </Animated.View>
    </View>
  );
}

// The cached Android layer must include the entire raised button and its shadow.
const DOCK_BLEED = 6;
const styles = StyleSheet.create({
  badge: {
    borderRadius: 9999,
    borderWidth: 1,
    overflow: "hidden",
    position: "absolute",
    right: -2,
    top: -2,
  },
  badgeGradient: {
    alignItems: "center",
    borderRadius: 9999,
    justifyContent: "center",
    minHeight: 16,
    minWidth: 16,
    paddingHorizontal: 4,
  },
  badgeText: {
    color: "#ffffff",
    fontFamily: "SofiaProBold",
    fontSize: 9,
    fontWeight: "normal",
  },
  compose: {
    alignItems: "center",
    borderRadius: 9999,
    height: 56,
    justifyContent: "center",
    width: 56,
  },
  dock: {
    alignItems: "center",
    left: 0,
    position: "absolute",
    right: 0,
    zIndex: 50,
  },
  controls: {
    alignItems: "center",
    flexDirection: "row",
    gap: 6,
    paddingHorizontal: 5,
  },
  panel: {
    position: "absolute",
    left: 0,
    right: 0,
    top: 4,
    bottom: 4,
    borderRadius: 16,
    borderWidth: 1,
  },
  // follow-btn-3d:active: a 1px press, no dimming.
  pressedShift: {
    transform: [{ translateY: 1 }],
  },
  side: {
    alignItems: "center",
    flexDirection: "row",
    gap: 2,
  },
  tab: {
    borderRadius: 12,
    height: 40,
    width: 40,
  },
  tabDisabled: {
    opacity: 0.4,
  },
  tabInner: {
    alignItems: "center",
    borderRadius: 12,
    height: 40,
    justifyContent: "center",
    width: 40,
  },
  tabTint: {
    borderRadius: 12,
    bottom: 0,
    left: 0,
    position: "absolute",
    right: 0,
    top: 0,
  },
});
