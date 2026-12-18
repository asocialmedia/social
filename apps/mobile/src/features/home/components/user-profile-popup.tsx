import { FontAwesome6 } from "@expo/vector-icons";
import { Image } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import { useRouter } from "expo-router";
import {
  Bookmark,
  CalendarDays,
  FileText,
  Flame,
  Globe,
  Link2,
  LogOut,
  Settings2,
  UserPlus,
  Users,
} from "lucide-react-native";
import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import {
  ScrollView,
  useWindowDimensions,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import avatarPlaceholder from "@/assets/images/avatar-placeholder.png";
import { Spinner3D } from "@/components/feedback/spinner-3d";
import { Gradient3D } from "@/components/surface/gradient-3d";
import { IconButton3D } from "@/components/surface/icon-button-3d";
// 1:1 native port of web UserProfilePopover in compact mode
// (components/home/sidebars/left/user-profile-popover.tsx), which is what the
// web mobile top bar renders. Same sections in the same order: banner,
// avatar + joined date, name + badge + handle, bio, socials, the 4-stat
// panel, the actions row, and the bookmarks row.
//
// Presentation is the one deliberate difference: the web anchors a popover
// under the avatar; on native the card floats top-left under the header
// inside a transparent modal (outside taps and Android back dismiss it).
//
// Profile and bookmark totals load when the popup opens, through the API base
// (getApiBaseUrl: dev server in dev, prod in release) with the stored session
// cookie (authClient.getCookie), mirroring web's /api/users/[id] query.
// Responses ride the popup cache (profile-cache.ts, web's 5-minute
// staleTime), so reopening is instant and background refreshes keep it fresh.
import { MotionModal } from "@/components/surface/motion-modal";
import {
  ORANGE_GRADIENT,
  ORANGE_PRESSED_GRADIENT,
} from "@/components/surface/recipes";
import { useSessionContext } from "@/features/auth/state/session";
import { imageCachePolicy } from "@/lib/cache/image-cache";
import { openExternalUrl } from "@/lib/interaction/open-url";
import { logWarn } from "@/lib/lifecycle/telemetry";
import { getApiBaseUrl } from "@/lib/network/api-env";
import {
  APPLE_PANEL_SHADOWS,
  APPLE_PANEL_SHADOWS_DARK,
  AVATAR_RING_SHADOWS,
  AVATAR_RING_SHADOWS_DARK,
  ERROR_SHADOWS,
  LOGIN_BUTTON_PRESSED_SHADOWS,
  LOGIN_BUTTON_PRESSED_SHADOWS_LIGHT,
  LOGIN_BUTTON_SHADOWS,
  LOGIN_BUTTON_SHADOWS_LIGHT,
  PROFILE_STATS_SHADOWS,
  PROFILE_STATS_SHADOWS_DARK,
  useAppTheme,
} from "@/theme";

import { BioContent } from "./bio-content";
import { LogoutDialog } from "./logout-dialog";
import { popupCache } from "./profile-cache";
import type { SocialLinkKind } from "./profile-utils";
import {
  formatJoinedDate,
  profilePopupLayout,
  formatNumber,
  getAuraFlameStyle,
  getSocialLinks,
  resolveProfileImageUrl,
  safeSocialUrl,
} from "./profile-utils";
import { usePopupProfile } from "./use-popup-profile";
import type { PopupDataState } from "./use-popup-profile";
import { BadgePanel, UserBadge } from "./user-badge";

type BrandIconName = "bluesky" | "github" | "linkedin" | "reddit" | "x-twitter";

const BRAND_ICONS: Record<
  Exclude<SocialLinkKind, "link" | "website">,
  BrandIconName
> = {
  bluesky: "bluesky",
  github: "github",
  linkedin: "linkedin",
  reddit: "reddit",
  twitter: "x-twitter",
};

function BannerContent({
  avatarUri,
  bannerUri,
}: {
  avatarUri: string | null;
  bannerUri: string | null;
}) {
  if (bannerUri) {
    return (
      <Image
        cachePolicy={imageCachePolicy(bannerUri)}
        contentFit="cover"
        source={{ uri: bannerUri }}
        style={styles.bannerImage}
      />
    );
  }
  if (avatarUri) {
    // Blurred avatar backdrop, like web's scale-110 blur-md layer.
    return (
      <Image
        blurRadius={20}
        cachePolicy={imageCachePolicy(avatarUri)}
        contentFit="cover"
        source={{ uri: avatarUri }}
        style={[styles.bannerImage, styles.bannerBlurred]}
      />
    );
  }
  return (
    <LinearGradient
      colors={["#ff9500", "#e65500", "#8b2f00"]}
      end={{ x: 1, y: 1 }}
      start={{ x: 0, y: 0 }}
      style={[styles.bannerImage, styles.bannerGradient]}
    />
  );
}

function SocialIcon({ color, kind }: { color: string; kind: SocialLinkKind }) {
  if (kind === "website") {
    return <Globe color={color} size={16} />;
  }
  if (kind === "link") {
    return <Link2 color={color} size={16} />;
  }
  return <FontAwesome6 color={color} name={BRAND_ICONS[kind]} size={15} />;
}

const statWidths = { 1: "100%", 2: "47%", 4: "22%" } as const;

interface PopupStatProps {
  columns: 1 | 2 | 4;
  icon: ReactNode;
  label: string;
  value: string;
}

function PopupStat({ columns, icon, label, value }: PopupStatProps) {
  const { theme } = useAppTheme();
  return (
    <View
      accessible
      accessibilityLabel={`${label}, ${value}`}
      style={[styles.stat, { flexBasis: statWidths[columns] }]}
    >
      {icon}
      <Text style={[styles.statValue, { color: theme.inputText }]}>
        {value}
      </Text>
      <Text style={[styles.statLabel, { color: theme.dividerText }]}>
        {label}
      </Text>
    </View>
  );
}

interface UserProfilePopupProps {
  onClose: () => void;
  userId: string | null;
}

export function UserProfilePopup({ onClose, userId }: UserProfilePopupProps) {
  const { isDark, theme } = useAppTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width, fontScale } = useWindowDimensions();
  const { cardWidth, columns } = profilePopupLayout(width, fontScale);
  const { signOut } = useSessionContext();
  const [displayedUserId, setDisplayedUserId] = useState(userId);
  if (userId && userId !== displayedUserId) {
    setDisplayedUserId(userId);
  }
  const { reload, state }: { reload: () => void; state: PopupDataState } =
    usePopupProfile(userId ?? displayedUserId);
  const [badgesOpen, setBadgesOpen] = useState(false);
  const [logoutOpen, setLogoutOpen] = useState(false);
  const [avatarFailed, setAvatarFailed] = useState(false);

  useEffect(() => {
    // A new account must never inherit the previous one's open panels.
    // oxlint-disable-next-line react/set-state-in-effect -- resetting UI state for a newly opened account, not derived data
    setBadgesOpen(false);
    // oxlint-disable-next-line react/set-state-in-effect -- same reset as above
    setLogoutOpen(false);
    // oxlint-disable-next-line react/set-state-in-effect -- a new profile retries its avatar instead of keeping the old failure
    setAvatarFailed(false);
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- userId is the reset trigger by design; reading it is unnecessary
  }, [userId]);
  // The popover is a floating surface on web (`.apple-panel`), so the card
  // takes that recipe rather than the flatter in-page `.surface-3d`, which is
  // missing the panel's wider outer drop.
  // The two orange pills are web's `.btn-3d` resting and `:active`. These ride
  // a Gradient3D, not a View wrapping a LinearGradient: React Native paints
  // inset shadows on the view's own background, so a gradient child covers the
  // inner lip and the dual border collapses to a single ring.
  const panelShadows = isDark ? APPLE_PANEL_SHADOWS_DARK : APPLE_PANEL_SHADOWS;
  const primaryShadows = isDark
    ? LOGIN_BUTTON_SHADOWS
    : LOGIN_BUTTON_SHADOWS_LIGHT;
  const primaryPressedShadows = isDark
    ? LOGIN_BUTTON_PRESSED_SHADOWS
    : LOGIN_BUTTON_PRESSED_SHADOWS_LIGHT;

  const closeLogout = () => setLogoutOpen(false);
  const confirmLogout = () => {
    // The next account must never see this one's cached popup.
    popupCache.clear();
    void signOut();
    setLogoutOpen(false);
    onClose();
  };

  const openLogoutDialog = () => {
    // Keep the popup mounted: the confirm dialog renders inside it, so
    // closing first would unmount the dialog before it ever appears.
    setLogoutOpen(true);
  };
  const profile = state.status === "ready" ? state.profile : null;
  const openProfile = () => {
    if (!profile) {
      return;
    }
    onClose();
    router.push({
      params: { username: profile.username },
      pathname: "/users/[username]",
    });
  };
  const bookmarkTotal = state.status === "ready" ? state.bookmarkTotal : null;
  const socialLinks = profile ? getSocialLinks(profile) : [];
  const flame = getAuraFlameStyle(profile?.aura ?? 0);
  const apiBase = getApiBaseUrl();
  const bannerUri = profile
    ? resolveProfileImageUrl(profile.bannerUrl, apiBase)
    : null;
  const avatarUri = profile
    ? resolveProfileImageUrl(profile.avatarUrl, apiBase)
    : null;
  const joined = profile ? formatJoinedDate(profile.createdAt) : "";

  return (
    <MotionModal
      animationType="fade"
      onDismiss={() => {
        if (!userId) {
          setDisplayedUserId(null);
        }
      }}
      onRequestClose={onClose}
      transparent
      visible={userId !== null}
    >
      {/* Transparent backdrop: outside taps dismiss, like the web popover. */}
      <ScrollView
        contentContainerStyle={[
          styles.backdrop,
          { paddingTop: insets.top + 64, paddingBottom: insets.bottom + 12 },
        ]}
      >
        <Pressable
          accessibilityLabel="Close profile menu"
          accessibilityRole="button"
          onPress={onClose}
          style={StyleSheet.absoluteFill}
        />
        <View
          style={[
            styles.card,
            {
              backgroundColor: theme.cardBg,
              borderColor: theme.cardBorder,
              boxShadow: panelShadows,
              width: cardWidth,
            },
          ]}
        >
          {state.status === "loading" ? (
            <View style={styles.center}>
              <Spinner3D size={44} />
            </View>
          ) : null}
          {state.status === "error" ? (
            <View style={styles.center}>
              <View
                style={[
                  styles.errorBox,
                  {
                    backgroundColor: theme.errorBannerBg,
                    boxShadow: ERROR_SHADOWS,
                  },
                ]}
              >
                <Text
                  style={[styles.errorText, { color: theme.errorBannerText }]}
                >
                  {state.message}
                </Text>
              </View>
              <Pressable
                hitSlop={6}
                onPress={() => reload()}
                style={styles.retryRow}
              >
                <Text style={[styles.retryText, { color: theme.auxLink }]}>
                  Try again
                </Text>
              </Pressable>
            </View>
          ) : null}
          {profile ? (
            <>
              <View style={styles.banner}>
                <BannerContent avatarUri={avatarUri} bannerUri={bannerUri} />
                <LinearGradient
                  colors={["rgba(255, 149, 0, 0.45)", "transparent"]}
                  end={{ x: 0.5, y: 1 }}
                  start={{ x: 0.5, y: 0 }}
                  style={styles.bannerScrim}
                />
                <LinearGradient
                  colors={["transparent", theme.cardBg]}
                  end={{ x: 0.5, y: 1 }}
                  start={{ x: 0.5, y: 0 }}
                  style={styles.bannerScrim}
                />
                <View
                  style={[
                    styles.bannerRule,
                    { backgroundColor: theme.cardBorder },
                  ]}
                />
              </View>

              <View style={styles.identity}>
                <View style={styles.avatarRow}>
                  <Pressable
                    accessibilityLabel={`Open @${profile.username}'s profile`}
                    accessibilityRole="link"
                    onPress={openProfile}
                    style={styles.avatarLink}
                  >
                    <View style={styles.avatarFrame}>
                      <Image
                        cachePolicy={imageCachePolicy(avatarUri)}
                        contentFit="cover"
                        onError={() => {
                          logWarn("profile.popup_avatar_failed", {});
                          setAvatarFailed(true);
                        }}
                        source={
                          avatarUri && !avatarFailed
                            ? { uri: avatarUri }
                            : avatarPlaceholder
                        }
                        style={[
                          styles.avatar,
                          { backgroundColor: theme.cardBg },
                        ]}
                      />
                      {/* 4px card ring (web ring-4) plus the avatar-ring bevel:
                          boxShadow is not part of expo-image's ImageStyle. */}
                      <View
                        pointerEvents="none"
                        style={[
                          styles.avatarRing,
                          {
                            borderColor: theme.cardBg,
                            boxShadow: isDark
                              ? AVATAR_RING_SHADOWS_DARK
                              : AVATAR_RING_SHADOWS,
                          },
                        ]}
                      />
                    </View>
                  </Pressable>
                  {joined ? (
                    <View style={styles.joined}>
                      <CalendarDays color={theme.dividerText} size={14} />
                      <Text
                        style={[
                          styles.joinedText,
                          { color: theme.dividerText },
                        ]}
                      >
                        Joined {joined}
                      </Text>
                    </View>
                  ) : null}
                </View>

                <View style={styles.nameBlock}>
                  <View style={styles.nameRow}>
                    <Pressable
                      accessibilityLabel={`Open @${profile.username}'s profile`}
                      accessibilityRole="link"
                      onPress={openProfile}
                      style={styles.identityLink}
                    >
                      <Text
                        numberOfLines={1}
                        style={[styles.name, { color: theme.inputText }]}
                      >
                        {profile.displayName || profile.username}
                      </Text>
                      <Text
                        style={[styles.handle, { color: theme.dividerText }]}
                      >
                        @{profile.username}
                      </Text>
                    </Pressable>
                    <UserBadge
                      badge={profile.badge}
                      badges={profile.badges}
                      communityRoles={profile.communityMemberships}
                      onToggle={() => setBadgesOpen((open) => !open)}
                      open={badgesOpen}
                    />
                  </View>
                  {/* Floating panel like web's hover card: absolutely
                      positioned over the content below, so the card must not
                      clip (overflow visible; only the banner clips itself). */}
                  {badgesOpen ? (
                    <View style={styles.badgePanel}>
                      <BadgePanel
                        apiBase={apiBase}
                        badge={profile.badge}
                        badges={profile.badges}
                        communityRoles={profile.communityMemberships}
                        onCommunityPress={(slug) => {
                          onClose();
                          router.push({
                            params: { slug },
                            pathname: "/a/[slug]",
                          });
                        }}
                      />
                    </View>
                  ) : null}
                </View>

                {profile.bio ? (
                  <View style={styles.bioWrap}>
                    <BioContent apiBase={apiBase} bio={profile.bio} />
                  </View>
                ) : null}

                {socialLinks.length > 0 ? (
                  <View style={styles.socials}>
                    {socialLinks.map((link) => (
                      <Pressable
                        accessibilityLabel={link.label}
                        accessibilityRole="link"
                        hitSlop={4}
                        key={link.label}
                        onPress={() => {
                          const url = safeSocialUrl(link);
                          if (url) {
                            void openExternalUrl(url);
                          }
                        }}
                        style={styles.socialBtn}
                      >
                        <SocialIcon
                          color={theme.dividerText}
                          kind={link.kind}
                        />
                      </Pressable>
                    ))}
                  </View>
                ) : null}
              </View>

              <View
                style={[
                  styles.stats,
                  {
                    backgroundColor: theme.containerBg,
                    borderColor: theme.cardBorder,
                    boxShadow: isDark
                      ? PROFILE_STATS_SHADOWS_DARK
                      : PROFILE_STATS_SHADOWS,
                  },
                ]}
              >
                <PopupStat
                  columns={columns}
                  icon={<FileText color={theme.dividerText} size={16} />}
                  label="Posts"
                  value={formatNumber(profile._count.posts)}
                />
                <PopupStat
                  columns={columns}
                  icon={<Users color={theme.dividerText} size={16} />}
                  label="Followers"
                  value={formatNumber(profile._count.followers)}
                />
                <PopupStat
                  columns={columns}
                  icon={<UserPlus color={theme.dividerText} size={16} />}
                  label="Following"
                  value={formatNumber(profile._count.following)}
                />
                <PopupStat
                  columns={columns}
                  icon={
                    <Flame
                      color={flame.color}
                      fill={flame.filled ? flame.color : "none"}
                      size={16}
                    />
                  }
                  label="Aura"
                  value={formatNumber(profile.aura)}
                />
              </View>

              <View style={styles.actions}>
                {/* h-9 premium pill, same construction as the bookmarks row
                    below: the shared AuthPrimaryButton is h-11 and would sit
                    taller than its siblings. */}
                <Pressable
                  accessibilityLabel="View profile"
                  accessibilityRole="button"
                  onPress={openProfile}
                  style={styles.actionBtn}
                >
                  {({ pressed }) => (
                    <Gradient3D
                      colors={
                        pressed ? ORANGE_PRESSED_GRADIENT : ORANGE_GRADIENT
                      }
                      radius={9999}
                      shadows={pressed ? primaryPressedShadows : primaryShadows}
                      style={[
                        styles.actionGradient,
                        pressed && styles.pressedPill,
                      ]}
                    >
                      <Text style={styles.actionText}>View Profile</Text>
                    </Gradient3D>
                  )}
                </Pressable>
                {/* Web's icon-btn-3d, and icon-btn-3d-danger for log out:
                    the recessed chip at rest plus the tinted gradient the
                    :hover recipe shows while pressed. */}
                <IconButton3D
                  accessibilityLabel="Open settings"
                  icon={Settings2}
                  onPress={() => {
                    onClose();
                    router.push("/settings");
                  }}
                  size={36}
                />
                <IconButton3D
                  accessibilityLabel="Log out"
                  danger
                  icon={LogOut}
                  onPress={openLogoutDialog}
                  size={36}
                />
              </View>

              <View style={styles.bookmarks}>
                <Pressable
                  accessibilityLabel="Open bookmarks"
                  accessibilityRole="button"
                  onPress={() => {
                    onClose();
                    router.push("/bookmarks");
                  }}
                  style={styles.bookmarksBtn}
                >
                  {({ pressed }) => (
                    <Gradient3D
                      colors={
                        pressed ? ORANGE_PRESSED_GRADIENT : ORANGE_GRADIENT
                      }
                      radius={9999}
                      shadows={pressed ? primaryPressedShadows : primaryShadows}
                      style={[
                        styles.bookmarksGradient,
                        pressed && styles.pressedPill,
                      ]}
                    >
                      <Bookmark color="#ffffff" size={16} />
                      <Text style={styles.bookmarksText}>Bookmarks</Text>
                      {bookmarkTotal !== null && bookmarkTotal > 0 ? (
                        <View style={styles.countChip}>
                          <Text style={styles.countText}>
                            {formatNumber(bookmarkTotal)}
                          </Text>
                        </View>
                      ) : null}
                    </Gradient3D>
                  )}
                </Pressable>
              </View>
            </>
          ) : null}
        </View>
      </ScrollView>

      <LogoutDialog
        onClose={closeLogout}
        onLogout={confirmLogout}
        open={logoutOpen}
      />
    </MotionModal>
  );
}

const styles = StyleSheet.create({
  actionBtn: {
    borderRadius: 9999,
    flex: 1,
  },
  actionGradient: {
    height: 36,
    paddingHorizontal: 16,
  },
  actionText: {
    color: "#ffffff",
    fontFamily: "SofiaProMed",
    fontSize: 14,
    fontWeight: "normal",
    letterSpacing: -0.3,
    ...({ textShadow: "0 1px 1px rgba(0, 0, 0, 0.2)" } as Record<
      string,
      string
    >),
  },
  actions: {
    alignItems: "center",
    flexDirection: "row",
    gap: 8,
    marginTop: 16,
    paddingHorizontal: 16,
  },
  avatar: {
    borderRadius: 16,
    height: 72,
    width: 72,
  },
  avatarFrame: {
    height: 72,
    width: 72,
  },
  avatarLink: {
    height: 72,
    width: 72,
  },
  avatarRing: {
    borderRadius: 16,
    borderWidth: 4,
    bottom: 0,
    left: 0,
    position: "absolute",
    right: 0,
    top: 0,
  },
  avatarRow: {
    alignItems: "flex-end",
    flexDirection: "row",
    justifyContent: "space-between",
    marginTop: -40,
    zIndex: 1,
  },
  backdrop: {
    flexGrow: 1,
  },
  badgePanel: {
    elevation: 8,
    left: 0,
    position: "absolute",
    top: 64,
    width: 256,
    zIndex: 10,
  },
  banner: {
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    height: 96,
    overflow: "hidden",
    position: "relative",
  },
  bannerBlurred: {
    opacity: 0.3,
  },
  bannerGradient: {
    opacity: 0.8,
  },
  bannerImage: {
    bottom: 0,
    left: 0,
    position: "absolute",
    right: 0,
    top: 0,
  },
  bannerRule: {
    bottom: 0,
    height: 1,
    left: 0,
    opacity: 0.4,
    position: "absolute",
    right: 0,
  },
  bannerScrim: {
    bottom: 0,
    left: 0,
    position: "absolute",
    right: 0,
    top: 0,
  },
  bioWrap: {
    marginTop: 10,
  },
  bookmarks: {
    marginTop: 12,
    paddingBottom: 16,
    paddingHorizontal: 16,
  },
  bookmarksBtn: {
    width: "100%",
  },
  bookmarksGradient: {
    flexDirection: "row",
    gap: 8,
    height: 36,
    justifyContent: "center",
    paddingHorizontal: 16,
  },
  bookmarksText: {
    color: "#ffffff",
    fontFamily: "SofiaProMed",
    fontSize: 14,
    fontWeight: "normal",
    letterSpacing: -0.3,
    ...({ textShadow: "0 1px 1px rgba(0, 0, 0, 0.2)" } as Record<
      string,
      string
    >),
  },
  card: {
    borderRadius: 16,
    borderWidth: 1,
    marginLeft: 12,
  },
  center: {
    alignItems: "center",
    justifyContent: "center",
    minHeight: 200,
    padding: 24,
  },
  countChip: {
    alignItems: "center",
    backgroundColor: "rgba(0, 0, 0, 0.15)",
    borderColor: "rgba(255, 255, 255, 0.4)",
    borderRadius: 9999,
    borderWidth: 1,
    justifyContent: "center",
    marginLeft: 8,
    minHeight: 20,
    minWidth: 20,
    paddingHorizontal: 4,
  },
  countText: {
    color: "#ffffff",
    fontFamily: "SofiaProMed",
    fontSize: 12,
    fontWeight: "normal",
  },
  errorBox: {
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  errorText: {
    fontFamily: "SofiaProMed",
    fontSize: 12,
    fontWeight: "normal",
    textAlign: "center",
  },
  handle: {
    fontFamily: "SofiaProReg",
    fontSize: 14,
    fontWeight: "normal",
  },
  identity: {
    paddingHorizontal: 16,
  },
  identityLink: {
    flexShrink: 1,
    minWidth: 0,
  },
  joined: {
    alignItems: "center",
    flexDirection: "row",
    gap: 6,
    paddingBottom: 4,
  },
  joinedText: {
    fontFamily: "SofiaProReg",
    fontSize: 12,
    fontWeight: "normal",
  },
  name: {
    flexShrink: 1,
    fontFamily: "SofiaProBold",
    fontSize: 18,
    fontWeight: "normal",
    lineHeight: 22,
  },
  nameBlock: {
    marginTop: 10,
  },
  nameRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: 6,
  },
  // Web's `.btn-3d:active` sinks the pill 1px; no opacity step, unlike the
  // ghost icon buttons IconButton3D handles on its own.
  pressedPill: {
    transform: [{ translateY: 1 }],
  },
  retryRow: {
    alignItems: "center",
    marginTop: 12,
  },
  retryText: {
    fontFamily: "SofiaProMed",
    fontSize: 14,
    fontWeight: "normal",
  },
  socialBtn: {
    alignItems: "center",
    borderRadius: 9999,
    height: 32,
    justifyContent: "center",
    width: 32,
  },
  socials: {
    alignItems: "center",
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
    marginTop: 12,
  },
  stat: {
    alignItems: "center",
    flexGrow: 1,
    gap: 2,
    minWidth: 0,
  },
  statLabel: {
    fontFamily: "SofiaProReg",
    fontSize: 12,
    fontWeight: "normal",
    textAlign: "center",
  },
  statValue: {
    fontFamily: "SofiaProBold",
    fontSize: 14,
    fontWeight: "normal",
  },
  stats: {
    borderRadius: 14,
    borderWidth: 1,
    flexDirection: "row",
    flexWrap: "wrap",
    columnGap: 4,
    rowGap: 12,
    marginHorizontal: 16,
    marginTop: 16,
    paddingHorizontal: 8,
    paddingVertical: 10,
  },
  stub: {
    opacity: 0.45,
  },
});
