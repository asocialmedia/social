// 1:1 native port of web MobileTopBar
// (components/layouts/navigation/mobile/mobile-top-bar.tsx).
// Left: avatar (signed in) or spacer (guest). Center: asm logo pinned to the
// bar's centerline via a full-size centered overlay, linking home. Right:
// notification bell with unread badge + search (signed in) or a premium
// (orange 3D) Log in pill (guest). The avatar opens the mobile user menu
// (same content as web's UserProfilePopover); session, unread count, and search
// are props, while the menu fetches its own profile data.

import { Image } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import { usePathname, useRouter } from "expo-router";
import { ArrowLeft, Bell, Search, X } from "lucide-react-native";
import { useContext, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import {
  AccessibilityInfo,
  Animated,
  Easing,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import asmLogo from "@/assets/images/asm.png";
import avatarPlaceholder from "@/assets/images/avatar-placeholder.png";
import { Gradient3D } from "@/components/surface/gradient-3d";
import { IconButton3D } from "@/components/surface/icon-button-3d";
import {
  ORANGE_GRADIENT,
  ORANGE_PRESSED_GRADIENT,
} from "@/components/surface/recipes";
import {
  HEADER_BAR_HEIGHT,
  subscribeHeaderVisibility,
} from "@/features/feed/lib/header-visibility";
import { requestFeedTop } from "@/features/feed/state/feed-store";
import {
  HEADER_ACTION_SIZE,
  HEADER_HORIZONTAL_PADDING,
} from "@/features/home/lib/header-layout";
import { useSearchStore } from "@/features/search/state/search-store";
import { logWarn } from "@/lib/lifecycle/telemetry";
import { getApiBaseUrl } from "@/lib/network/api-env";
import {
  AVATAR_RING_SHADOWS,
  AVATAR_RING_SHADOWS_DARK,
  ICON_BUTTON_SHADOWS_DARK,
  ICON_BUTTON_SHADOWS_LIGHT,
  LOGIN_BUTTON_PRESSED_SHADOWS,
  LOGIN_BUTTON_PRESSED_SHADOWS_LIGHT,
  LOGIN_BUTTON_SHADOWS,
  LOGIN_BUTTON_SHADOWS_LIGHT,
  useAppTheme,
} from "@/theme";

import { NAV_ACTIVE_DARK, NAV_ACTIVE_LIGHT } from "./mobile-bottom-nav";
import { ProfileSidebarContext } from "./profile-sidebar-layout";
import { resolveProfileImageUrl } from "./profile-utils";
import { usePopupProfile } from "./use-popup-profile";
import { UserProfilePopup } from "./user-profile-popup";

// Shared hide-on-scroll progress (0 shown, 1 hidden), driven natively by
// MobileHeader and followed by the content below in HomeScreen. Module
// scope: exactly one header instance owns the animation.
export const headerSlide = new Animated.Value(0);

// Retained routes share one native animation. A newly mounted header must
// never restart or cancel another route's transition.
let currentHeaderHidden = false;
let headerAnimating = false;
let headerReduceMotion = false;
let activeHeaderAnimation: Animated.CompositeAnimation | null = null;
const headerMotionListeners = new Set<
  (state: { hidden: boolean; animating: boolean }) => void
>();

function emitHeaderMotion() {
  const snapshot = { hidden: currentHeaderHidden, animating: headerAnimating };
  for (const listener of headerMotionListeners) {
    listener(snapshot);
  }
}

if (typeof AccessibilityInfo?.isReduceMotionEnabled === "function") {
  void AccessibilityInfo.isReduceMotionEnabled()
    .then((enabled) => {
      headerReduceMotion = enabled;
      return enabled;
    })
    .catch(() => null);
  AccessibilityInfo.addEventListener?.("reduceMotionChanged", (enabled) => {
    headerReduceMotion = enabled;
  });
}

subscribeHeaderVisibility((hidden) => {
  currentHeaderHidden = hidden;
  activeHeaderAnimation?.stop();
  const duration = headerReduceMotion ? 0 : 220;
  headerAnimating = duration > 0;
  emitHeaderMotion();
  const animation = Animated.timing(headerSlide, {
    duration,
    easing: Easing.out(Easing.cubic),
    toValue: hidden ? 1 : 0,
    useNativeDriver: Platform.OS !== "web",
  });
  activeHeaderAnimation = animation;
  animation.start(({ finished }) => {
    if (activeHeaderAnimation === animation) {
      activeHeaderAnimation = null;
    }
    if (finished && headerAnimating) {
      headerAnimating = false;
      emitHeaderMotion();
    }
  });
});

const HEADER_DISPATCH_COOLDOWN_MS = 350;

interface MobileHeaderProps {
  children?: ReactNode;
  onBack?: () => void;
  backLabel?: string;
  hideOnScroll?: boolean;
  onSearchPress?: () => void;
  searchOpen?: boolean;
  searchLabel?: string;
  unreadCount?: number;
  user?: {
    avatarUrl?: string | null;
    id: string;
    image?: string | null;
    username: string;
  } | null;
}

export function MobileHeader({
  children,
  onBack,
  backLabel = "Back to profile",
  hideOnScroll = true,
  onSearchPress,
  searchOpen,
  searchLabel = "Search",
  unreadCount = 0,
  user = null,
}: MobileHeaderProps) {
  const { isDark, theme } = useAppTheme();
  const router = useRouter();
  const pathname = usePathname();
  const showSidebar = useContext(ProfileSidebarContext);
  const dispatchedAt = useRef(-Infinity);
  const [headerMotion, setHeaderMotion] = useState(() => ({
    hidden: currentHeaderHidden,
    animating: headerAnimating,
  }));
  useEffect(() => {
    if (!hideOnScroll) {
      return;
    }
    const listener = (next: { hidden: boolean; animating: boolean }) => {
      setHeaderMotion(next);
    };
    headerMotionListeners.add(listener);
    return () => {
      headerMotionListeners.delete(listener);
    };
  }, [hideOnScroll]);
  const barHidden = hideOnScroll && headerMotion.hidden;
  const barAnimating = hideOnScroll && headerMotion.animating;
  const allowDispatch = () => {
    const now = performance.now();
    if (now - dispatchedAt.current < HEADER_DISPATCH_COOLDOWN_MS) {
      return false;
    }
    dispatchedAt.current = now;
    return true;
  };
  const [profileUserId, setProfileUserId] = useState<string | null>(null);
  if (profileUserId && (showSidebar || profileUserId !== user?.id)) {
    setProfileUserId(null);
  }
  // The URL that last failed to load. A boolean would stick forever: a new
  // (valid) URL must render normally, which comparing against the failed
  // one guarantees without key-remount tricks.
  const [failedAvatarUri, setFailedAvatarUri] = useState<string | null>(null);
  const translateUp = headerSlide.interpolate({
    inputRange: [0, 1],
    outputRange: [0, -HEADER_BAR_HEIGHT],
  });
  const iconShadows = isDark
    ? ICON_BUTTON_SHADOWS_DARK
    : ICON_BUTTON_SHADOWS_LIGHT;
  // The guest pill is web's `.btn-3d` resting and `:active`. It rides a
  // Gradient3D, not a View wrapping a LinearGradient: React Native paints inset
  // shadows on the view's own background, so a gradient child covering the pill
  // hides the bright inner lip and the dual border collapses to one ring.
  // Light mode needs its own recipe; the base `.btn-3d` stack is the dark one.
  const loginShadows = isDark
    ? LOGIN_BUTTON_SHADOWS
    : LOGIN_BUTTON_SHADOWS_LIGHT;
  const loginPressedShadows = isDark
    ? LOGIN_BUTTON_PRESSED_SHADOWS
    : LOGIN_BUTTON_PRESSED_SHADOWS_LIGHT;
  // Web MobileTopBar reads user.avatarUrl ?? user.image: custom uploads live
  // in avatarUrl while the session's image only covers OAuth providers. The
  // popup profile (cache-first, shared with the popup itself) carries the
  // DB avatarUrl, so the header resolves the same precedence.
  const { state: popupState } = usePopupProfile(user?.id ?? null);
  const profileAvatar =
    popupState.status === "ready" ? popupState.profile.avatarUrl : null;
  const rawAvatar = profileAvatar ?? user?.avatarUrl ?? user?.image ?? null;
  const avatarUri = rawAvatar
    ? resolveProfileImageUrl(rawAvatar, getApiBaseUrl())
    : null;

  const avatar = user ? (
    <Pressable
      accessibilityLabel={`Open profile menu for ${user.username}`}
      accessibilityRole="button"
      hitSlop={6}
      onPress={showSidebar ?? (() => setProfileUserId(user.id))}
    >
      <View style={styles.avatarFrame}>
        <Image
          cachePolicy="memory-disk"
          contentFit="cover"
          key={avatarUri ?? "placeholder"}
          onError={() => {
            logWarn("profile.header_avatar_failed", {});
            setFailedAvatarUri(avatarUri);
          }}
          source={
            avatarUri && avatarUri !== failedAvatarUri
              ? { uri: avatarUri }
              : avatarPlaceholder
          }
          style={[styles.avatar, { backgroundColor: theme.cardBg }]}
        />
        {/* Expo Image needs a separate overlay for the avatar ring. */}
        <View
          style={[
            styles.avatarRing,
            {
              boxShadow: isDark
                ? AVATAR_RING_SHADOWS_DARK
                : AVATAR_RING_SHADOWS,
              pointerEvents: "none",
            },
          ]}
        />
      </View>
    </Pressable>
  ) : null;
  const bar = (
    <Animated.View
      accessibilityElementsHidden={barHidden}
      importantForAccessibility={barHidden ? "no-hide-descendants" : "auto"}
      pointerEvents={barHidden ? "none" : "auto"}
      renderToHardwareTextureAndroid={barAnimating}
      style={{
        transform: [{ translateY: hideOnScroll ? translateUp : 0 }],
      }}
    >
      <View
        style={[
          styles.bar,
          {
            backgroundColor: theme.containerBg,
            borderBottomColor: theme.cardBorder,
          },
        ]}
      >
        <View style={[styles.sideLeft, onBack ? { gap: 8, width: 84 } : null]}>
          {onBack ? (
            <IconButton3D
              accessibilityLabel={backLabel}
              icon={ArrowLeft}
              onPress={onBack}
              size={32}
            />
          ) : null}
          {children ? null : avatar}
        </View>

        {/* Full-bar centered overlay: the logo sits on the bar's centerline
            no matter how wide the side columns are (same as web). Touches
            pass through everywhere except the logo itself. */}
        <View style={[styles.centerOverlay, { pointerEvents: "box-none" }]}>
          <Pressable
            style={styles.homeLink}
            accessibilityLabel={
              pathname === "/"
                ? "asocialmedia, Home"
                : "asocialmedia, go to Home"
            }
            accessibilityRole="link"
            hitSlop={6}
            onPress={() => {
              if (pathname === "/") {
                requestFeedTop("home");
              } else if (allowDispatch()) {
                router.dismissTo("/");
              }
            }}
          >
            <Image
              accessibilityElementsHidden
              contentFit="contain"
              importantForAccessibility="no"
              source={asmLogo}
              style={styles.logo}
            />
          </Pressable>
        </View>

        <View
          style={[
            styles.sideRight,
            user ? styles.sideRightUser : styles.sideRightGuest,
          ]}
        >
          {user ? (
            <Pressable
              accessibilityLabel={
                unreadCount > 0
                  ? `Notifications, ${unreadCount} unread`
                  : "Notifications"
              }
              accessibilityRole="button"
              hitSlop={6}
              onPress={() => {
                if (allowDispatch()) {
                  router.push("/notifications");
                }
              }}
            >
              {({ pressed }) => {
                // Web adds `.pill-nav-active` to the bell on /notifications:
                // the dock's tonal tint, hairline and lip, plus a filled
                // primary glyph.
                const onNotifications = pathname.startsWith("/notifications");
                const activeTone = isDark ? NAV_ACTIVE_DARK : NAV_ACTIVE_LIGHT;
                const bell = (
                  <Bell
                    color={
                      onNotifications ? activeTone.color : theme.passkeyIcon
                    }
                    fill={onNotifications ? activeTone.color : "none"}
                    size={20}
                  />
                );
                const badge =
                  unreadCount > 0 ? (
                    <View
                      accessibilityElementsHidden
                      importantForAccessibility="no-hide-descendants"
                      style={[styles.badge, { borderColor: theme.containerBg }]}
                    >
                      <LinearGradient
                        colors={["#ff9500", "#e65500"]}
                        end={{ x: 0.5, y: 1 }}
                        start={{ x: 0.5, y: 0 }}
                        style={styles.badgeGradient}
                      >
                        <Text style={styles.badgeText}>
                          {unreadCount > 99 ? "99+" : unreadCount}
                        </Text>
                      </LinearGradient>
                    </View>
                  ) : null;
                if (onNotifications) {
                  return (
                    <Gradient3D
                      colors={activeTone.tint}
                      shadows={activeTone.shadows}
                      style={[styles.iconBtn, pressed && styles.pressedShift]}
                    >
                      {bell}
                      {badge}
                    </Gradient3D>
                  );
                }
                return (
                  <View
                    style={[
                      styles.iconBtn,
                      {
                        backgroundColor: theme.passkeyBg,
                        boxShadow: iconShadows,
                      },
                      pressed && styles.pressedShift,
                    ]}
                  >
                    {bell}
                    {badge}
                  </View>
                );
              }}
            </Pressable>
          ) : (
            <Pressable
              accessibilityLabel="Log in"
              accessibilityRole="button"
              onPress={() => {
                if (allowDispatch()) {
                  router.push("/(auth)/login");
                }
              }}
            >
              {({ pressed }) => (
                <Gradient3D
                  colors={pressed ? ORANGE_PRESSED_GRADIENT : ORANGE_GRADIENT}
                  radius={9999}
                  shadows={pressed ? loginPressedShadows : loginShadows}
                  style={[styles.loginPill, pressed && styles.loginPillPressed]}
                >
                  <Text style={styles.loginPillText}>Log in</Text>
                </Gradient3D>
              )}
            </Pressable>
          )}
          {user || searchOpen !== undefined ? (
            <Pressable
              accessibilityLabel={searchOpen ? "Close search" : searchLabel}
              accessibilityRole="button"
              accessibilityState={
                searchOpen === undefined ? undefined : { expanded: searchOpen }
              }
              hitSlop={6}
              onPress={
                onSearchPress ?? (() => useSearchStore.getState().open())
              }
            >
              {({ pressed }) => (
                <View
                  style={[
                    styles.iconBtn,
                    {
                      backgroundColor: theme.passkeyBg,
                      boxShadow: iconShadows,
                    },
                    pressed && styles.pressedShift,
                  ]}
                >
                  {searchOpen ? (
                    <X color={theme.passkeyIcon} size={20} />
                  ) : (
                    <Search color={theme.passkeyIcon} size={20} />
                  )}
                </View>
              )}
            </Pressable>
          ) : null}
        </View>
      </View>
    </Animated.View>
  );
  return (
    <SafeAreaView
      edges={["top"]}
      style={{ backgroundColor: theme.containerBg }}
    >
      {children ? (
        <HomeHeaderRows avatar={avatar} bar={bar}>
          {children}
        </HomeHeaderRows>
      ) : (
        <View style={{ overflow: "hidden" }}>{bar}</View>
      )}
      {showSidebar ? null : (
        <UserProfilePopup
          onClose={() => setProfileUserId(null)}
          userId={profileUserId}
        />
      )}
    </SafeAreaView>
  );
}

// Both rows share one hit target and image. The feed moves the rows up while
// the avatar travels down to the measured tab center on the same native clock.
function HomeHeaderRows({
  avatar,
  bar,
  children,
}: {
  avatar: ReactNode;
  bar: ReactNode;
  children: ReactNode;
}) {
  const [tabCenter, setTabCenter] = useState(HEADER_BAR_HEIGHT + 25);
  const transform = useMemo(() => {
    const destination = tabCenter - HEADER_BAR_HEIGHT / 2;
    return [
      {
        translateY: headerSlide.interpolate({
          inputRange: [0, 0.6, 1],
          outputRange: [0, destination * 0.6 + 4, destination],
        }),
      },
      {
        translateX: headerSlide.interpolate({
          inputRange: [0, 1],
          outputRange: [0, (HEADER_ACTION_SIZE - AVATAR_SIZE) / 2],
        }),
      },
      {
        scale: headerSlide.interpolate({
          inputRange: [0, 0.6, 1],
          outputRange: [1, 0.8, HEADER_ACTION_SIZE / AVATAR_SIZE],
        }),
      },
    ];
  }, [tabCenter]);
  return (
    <View>
      {avatar ? (
        <Animated.View
          pointerEvents="box-none"
          style={[styles.movingAvatar, { transform }]}
        >
          {avatar}
        </Animated.View>
      ) : null}
      {bar}
      <View
        onLayout={({ nativeEvent: { layout } }) =>
          setTabCenter(layout.y + layout.height / 2)
        }
      >
        {children}
      </View>
    </View>
  );
}

const AVATAR_SIZE = 40;
const styles = StyleSheet.create({
  movingAvatar: {
    position: "absolute",
    left: HEADER_HORIZONTAL_PADDING - 6,
    top: (HEADER_BAR_HEIGHT - AVATAR_SIZE) / 2 - 6,
    padding: 6,
    zIndex: 11,
  },
  avatar: {
    borderRadius: 12,
    height: AVATAR_SIZE,
    width: AVATAR_SIZE,
  },
  avatarFrame: {
    height: AVATAR_SIZE,
    width: AVATAR_SIZE,
  },
  avatarRing: {
    borderRadius: 12,
    bottom: 0,
    left: 0,
    position: "absolute",
    right: 0,
    top: 0,
  },
  badge: {
    borderRadius: 9999,
    borderWidth: 1,
    overflow: "hidden",
    position: "absolute",
    right: -10,
    top: -6,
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
  bar: {
    alignItems: "center",
    borderBottomWidth: 1,
    flexDirection: "row",
    gap: 8,
    minHeight: 56,
    paddingHorizontal: HEADER_HORIZONTAL_PADDING,
    paddingVertical: 8,
  },
  centerOverlay: {
    alignItems: "center",
    bottom: 0,
    justifyContent: "center",
    left: 0,
    position: "absolute",
    right: 0,
    top: 0,
  },
  iconBtn: {
    alignItems: "center",
    borderRadius: 9999,
    height: HEADER_ACTION_SIZE,
    justifyContent: "center",
    width: HEADER_ACTION_SIZE,
  },
  loginPill: {
    height: 32,
    paddingHorizontal: 14,
  },
  // Web's `.btn-3d:active` sinks the pill 1px with no opacity step; the ghost
  // icon buttons keep the opacity fade in `pressedShift`.
  loginPillPressed: {
    transform: [{ translateY: 1 }],
  },
  loginPillText: {
    color: "#ffffff",
    fontFamily: "SofiaProBold",
    fontSize: 12,
    fontWeight: "normal",
  },
  homeLink: {
    alignItems: "center",
    justifyContent: "center",
    width: 56,
    height: 44,
  },
  logo: {
    height: 36,
    width: 48,
  },
  pressedShift: {
    opacity: 0.88,
    transform: [{ translateY: 1 }],
  },
  sideLeft: {
    alignItems: "center",
    flexDirection: "row",
    width: 40,
    zIndex: 1,
  },
  sideRight: {
    alignItems: "center",
    flexDirection: "row",
    gap: 8,
    justifyContent: "flex-end",
    marginLeft: "auto",
    zIndex: 1,
  },
  sideRightGuest: {
    flexShrink: 0,
  },
  sideRightUser: {
    width: 88,
  },
});
