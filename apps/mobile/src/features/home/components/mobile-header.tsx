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
import { useContext, useEffect, useState } from "react";
import {
  Animated,
  Easing,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import {
  SafeAreaView,
  useSafeAreaInsets,
} from "react-native-safe-area-context";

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

interface MobileHeaderProps {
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
  onBack,
  backLabel = "Back to profile",
  hideOnScroll = true,
  onSearchPress,
  searchOpen = false,
  searchLabel = "Search",
  unreadCount = 0,
  user = null,
}: MobileHeaderProps) {
  const { isDark, theme } = useAppTheme();
  const router = useRouter();
  const pathname = usePathname();
  const sidebar = useContext(ProfileSidebarContext);
  const [profileUserId, setProfileUserId] = useState<string | null>(null);
  if (profileUserId && (sidebar || profileUserId !== user?.id)) {
    setProfileUserId(null);
  }
  // The URL that last failed to load. A boolean would stick forever: a new
  // (valid) URL must render normally, which comparing against the failed
  // one guarantees without key-remount tricks.
  const [failedAvatarUri, setFailedAvatarUri] = useState<string | null>(null);
  // Hide-on-scroll: one shared native-driven value slides the bar away and
  // the content below follows by the same distance, so the two stay in sync
  // at 60fps with zero layout work (a single view can only use one driver,
  // which is why the slide and the follow live on separate nodes sharing
  // this value). The bar travels its full height plus the status inset so
  // no sliver stays visible.
  const [headerHidden, setHeaderHidden] = useState(false);
  const insets = useSafeAreaInsets();

  useEffect(
    () => subscribeHeaderVisibility((isHidden) => setHeaderHidden(isHidden)),
    []
  );

  useEffect(() => {
    const slide = Animated.timing(headerSlide, {
      duration: 220,
      easing: Easing.out(Easing.cubic),
      toValue: headerHidden ? 1 : 0,
      useNativeDriver: Platform.OS !== "web",
    });
    slide.start();
    return () => {
      slide.stop();
    };
  }, [headerHidden]);

  const translateUp = headerSlide.interpolate({
    inputRange: [0, 1],
    outputRange: [0, -(HEADER_BAR_HEIGHT + insets.top)],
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

  return (
    <SafeAreaView
      edges={["top"]}
      style={{ backgroundColor: theme.containerBg }}
    >
      <Animated.View
        renderToHardwareTextureAndroid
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
          <View
            style={[styles.sideLeft, onBack ? { gap: 8, width: 84 } : null]}
          >
            {onBack ? (
              <IconButton3D
                accessibilityLabel={backLabel}
                icon={ArrowLeft}
                onPress={onBack}
                size={32}
              />
            ) : null}
            {user && !sidebar?.open ? (
              <Pressable
                accessibilityLabel={`Open profile menu for ${user.username}`}
                accessibilityRole="button"
                hitSlop={6}
                onPress={sidebar?.show ?? (() => setProfileUserId(user.id))}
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
                  {/* avatar-ring bevel: boxShadow is not part of expo-image's
                    ImageStyle, so the ring rides an overlay like the web's
                    box-shadow layer does. */}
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
            ) : null}
          </View>

          {/* Full-bar centered overlay: the logo sits on the bar's centerline
            no matter how wide the side columns are (same as web). Touches
            pass through everywhere except the logo itself. */}
          <View style={[styles.centerOverlay, { pointerEvents: "box-none" }]}>
            <Pressable
              hitSlop={6}
              onPress={() => {
                if (pathname !== "/") {
                  router.dismissTo("/");
                }
              }}
            >
              <Image
                accessibilityLabel="asocialmedia"
                contentFit="contain"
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
              <>
                <Pressable
                  accessibilityLabel="Notifications"
                  accessibilityRole="button"
                  hitSlop={6}
                  onPress={() => router.push("/notifications")}
                >
                  {({ pressed }) => {
                    // Web adds `.pill-nav-active` to the bell on /notifications:
                    // the dock's tonal tint, hairline and lip, plus a filled
                    // primary glyph.
                    const onNotifications =
                      pathname.startsWith("/notifications");
                    const activeTone = isDark
                      ? NAV_ACTIVE_DARK
                      : NAV_ACTIVE_LIGHT;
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
                          style={[
                            styles.badge,
                            { borderColor: theme.containerBg },
                          ]}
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
                          style={[
                            styles.iconBtn,
                            pressed && styles.pressedShift,
                          ]}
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
                <Pressable
                  accessibilityLabel={searchOpen ? "Close search" : searchLabel}
                  accessibilityRole="button"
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
              </>
            ) : (
              <Pressable
                accessibilityLabel="Log in"
                accessibilityRole="button"
                onPress={() => {
                  router.push("/(auth)/login");
                }}
              >
                {({ pressed }) => (
                  <Gradient3D
                    colors={pressed ? ORANGE_PRESSED_GRADIENT : ORANGE_GRADIENT}
                    radius={9999}
                    shadows={pressed ? loginPressedShadows : loginShadows}
                    style={[
                      styles.loginPill,
                      pressed && styles.loginPillPressed,
                    ]}
                  >
                    <Text style={styles.loginPillText}>Log in</Text>
                  </Gradient3D>
                )}
              </Pressable>
            )}
          </View>
        </View>
      </Animated.View>
      {sidebar ? null : (
        <UserProfilePopup
          onClose={() => setProfileUserId(null)}
          userId={profileUserId}
        />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  avatar: {
    borderRadius: 12,
    height: 40,
    width: 40,
  },
  avatarFrame: {
    height: 40,
    width: 40,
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
    paddingHorizontal: 12,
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
    height: 36,
    justifyContent: "center",
    width: 36,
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
