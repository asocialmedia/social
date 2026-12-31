import { profileNavigation } from "@asm/ui/lib/profile-navigation";
import { Image } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import { usePathname, useRouter } from "expo-router";
import {
  Bookmark,
  Flame,
  Info,
  LogOut,
  MessagesSquare,
  Moon,
  Settings2,
  SquarePen,
  Sun,
  UserRound,
  Users,
  X,
} from "lucide-react-native";
import { useState } from "react";
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import asmLogo from "@/assets/images/asm.png";
import avatarPlaceholder from "@/assets/images/avatar-placeholder.png";
import { SidebarSkeleton } from "@/components/feedback/sidebar-skeleton";
import { Gradient3D } from "@/components/surface/gradient-3d";
import { IconButton3D } from "@/components/surface/icon-button-3d";
import { btnSurface, well3d } from "@/components/surface/recipes";
import { AuthPrimaryButton } from "@/features/auth/components/auth-primary-button";
import { useSessionContext } from "@/features/auth/state/session";
import { openPostComposer } from "@/features/composer/state/open-post-composer";
import { chip3d } from "@/features/messages/lib/message-recipes";
import { imageCachePolicy } from "@/lib/cache/image-cache";
import { haptic } from "@/lib/interaction/haptics";
import { sidebarRevealLayout } from "@/lib/interaction/sidebar-reveal";
import { getApiBaseUrl } from "@/lib/network/api-env";
import {
  AVATAR_RING_SHADOWS,
  AVATAR_RING_SHADOWS_DARK,
  SURFACE_SHADOWS,
  SURFACE_SHADOWS_DARK,
  useAppTheme,
} from "@/theme";
import { useThemePreference } from "@/theme/theme-preference-native";

import { NAV_ACTIVE_DARK, NAV_ACTIVE_LIGHT } from "./mobile-bottom-nav";
import type { PopupProfile } from "./profile-data";
import { ProfileDrawerCover } from "./profile-drawer-cover";
import {
  RecentChats,
  JoinedCommunities,
  MessagesBadge,
} from "./profile-shortcuts";
import {
  formatNumber,
  getAuraFlameStyle,
  profileSidebarColumns,
  shouldPinProfileAccount,
  resolveProfileImageUrl,
} from "./profile-utils";
import type { PopupDataState } from "./use-popup-profile";
import { UserBadge } from "./user-badge";

const icons = {
  Bookmark,
  MessagesSquare,
  UserRound,
  Users,
};

function FooterButtonBackground() {
  const { isDark } = useAppTheme();
  const neutral = btnSurface(isDark).resting;
  return (
    <Gradient3D
      colors={neutral.colors}
      shadows={neutral.shadows}
      style={StyleSheet.absoluteFill}
    />
  );
}

function AppearanceSwitch() {
  const { theme, isDark } = useAppTheme();
  const setPreference = useThemePreference((state) => state.setPreference);
  const Icon = isDark ? Sun : Moon;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={
        isDark ? "Switch to light mode" : "Switch to dark mode"
      }
      hitSlop={2}
      onPress={() => {
        haptic();
        setPreference(isDark ? "light" : "dark");
      }}
      style={({ pressed }) => [styles.themeButton, pressed && styles.subdued]}
    >
      <FooterButtonBackground />
      <Icon size={20} color={theme.dividerText} />
    </Pressable>
  );
}

function DrawerAccount({
  profile,
  onClose,
  onProfile,
  stacked,
}: {
  profile: PopupProfile;
  onClose: () => void;
  onProfile: () => void;
  stacked: boolean;
}) {
  const { theme, isDark } = useAppTheme();
  const router = useRouter();
  const well = well3d(isDark);
  const [failed, setFailed] = useState(false);
  const avatar = resolveProfileImageUrl(profile.avatarUrl, getApiBaseUrl());
  const { username } = profile;
  const metrics = [
    {
      label: "Posts",
      count: profile._count.posts,
      pathname: "/users/[username]",
    },
    {
      label: "Followers",
      count: profile._count.followers,
      pathname: "/users/[username]/followers",
    },
    {
      label: "Following",
      count: profile._count.following,
      pathname: "/users/[username]/following",
    },
  ] as const;
  return (
    <>
      <View style={styles.identity}>
        <Pressable
          accessibilityRole="link"
          accessibilityLabel={`Open @${username}'s profile`}
          onPress={onProfile}
          style={({ pressed }) => [
            styles.identityLink,
            pressed && styles.subdued,
          ]}
        >
          <View>
            <Image
              cachePolicy={imageCachePolicy(avatar)}
              contentFit="cover"
              source={avatar && !failed ? { uri: avatar } : avatarPlaceholder}
              onError={() => setFailed(true)}
              style={styles.avatar}
            />
            <View
              pointerEvents="none"
              style={[
                StyleSheet.absoluteFill,
                styles.avatar,
                {
                  boxShadow: isDark
                    ? AVATAR_RING_SHADOWS_DARK
                    : AVATAR_RING_SHADOWS,
                },
              ]}
            />
          </View>
          <View style={styles.names}>
            <View style={styles.nameRow}>
              <Text
                numberOfLines={1}
                style={[styles.name, { color: theme.inputText, flexShrink: 1 }]}
              >
                {profile.displayName || username}
              </Text>{" "}
              <UserBadge
                compact
                badge={profile.badge}
                badges={profile.badges}
                communityRoles={profile.communityMemberships}
              />
            </View>
            <Text
              numberOfLines={1}
              style={[styles.small, { color: theme.dividerText }]}
            >
              @{username}
            </Text>
          </View>
        </Pressable>
        <IconButton3D
          icon={Settings2}
          size={40}
          iconSize={18}
          accessibilityLabel="Settings"
          onPress={() => {
            onClose();
            router.navigate("/settings");
          }}
        />
      </View>
      <View
        style={[
          styles.stats,
          {
            backgroundColor: well.background,
            borderColor: well.border,
            boxShadow: well.shadows,
          },
          !stacked && styles.columns,
        ]}
      >
        {metrics.map(({ label, count, pathname }) => (
          <Pressable
            key={label}
            accessibilityLabel={`${label}, ${formatNumber(count)}`}
            accessibilityRole="link"
            onPress={() => {
              onClose();
              router.push({ pathname, params: { username } });
            }}
            style={({ pressed }) => [
              styles.metric,
              stacked ? styles.stacked : styles.column,
              pressed && styles.subdued,
            ]}
          >
            <Text style={[styles.value, { color: theme.inputText }]}>
              {formatNumber(count)}
            </Text>
            <Text style={[styles.small, { color: theme.dividerText }]}>
              {label}
            </Text>
          </Pressable>
        ))}
      </View>
    </>
  );
}

function DrawerPages({
  username,
  bookmarks,
  onClose,
  onProfile,
}: {
  username?: string | null;
  bookmarks: number | null;
  onClose: () => void;
  onProfile: () => void;
}) {
  const { isDark, theme } = useAppTheme();
  const router = useRouter();
  const pathname = usePathname();
  const active = isDark ? NAV_ACTIVE_DARK : NAV_ACTIVE_LIGHT;
  const chip = chip3d(isDark);
  return (
    <View style={styles.pages}>
      {profileNavigation.map(({ label, icon, href }) => {
        const Icon = icons[icon];
        const selected = href
          ? pathname === href
          : pathname === `/users/${username}`;
        const color = selected ? active.color : theme.inputText;
        const disabled = !href && !username;
        return (
          <View key={label}>
            <Pressable
              accessibilityRole="link"
              accessibilityState={{ selected, disabled }}
              disabled={disabled}
              onPress={() => {
                if (!href) {
                  onProfile();
                  return;
                }
                onClose();
                if (pathname === href) {
                  return;
                }
                router.navigate(href);
              }}
              style={({ pressed }) => [
                styles.page,
                (disabled || pressed) && styles.subdued,
              ]}
            >
              {selected ? (
                <Gradient3D
                  radius={16}
                  colors={active.tint}
                  shadows={active.shadows}
                  style={StyleSheet.absoluteFill}
                />
              ) : null}
              <Icon color={color} size={24} />
              <Text style={[styles.label, { color }]}>{label}</Text>
              {href === "/messages" ? <MessagesBadge /> : null}
              {href === "/bookmarks" && bookmarks && bookmarks > 0 ? (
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
                  <Text style={[styles.small, { color: theme.dividerText }]}>
                    {formatNumber(bookmarks)}
                  </Text>
                </View>
              ) : null}
            </Pressable>
            {href === "/messages" ? <RecentChats onClose={onClose} /> : null}
            {href === "/communities" ? (
              <JoinedCommunities onClose={onClose} />
            ) : null}
          </View>
        );
      })}
    </View>
  );
}

export function ProfileDrawer({
  state,
  onClose,
  onRetry,
  onLogout,
}: {
  state: PopupDataState;
  onClose: () => void;
  onRetry: () => void;
  onLogout: () => void;
}) {
  const { isDark, theme } = useAppTheme();
  const insets = useSafeAreaInsets();
  const { width, height, fontScale } = useWindowDimensions();
  const { user } = useSessionContext();
  const router = useRouter();
  const pathname = usePathname();
  const { drawerWidth } = sidebarRevealLayout(width, "left");
  const available = drawerWidth - insets.left - 40;
  const stacked = profileSidebarColumns(available, fontScale) === 1;
  const pinAccount = shouldPinProfileAccount(
    height - insets.top - insets.bottom,
    fontScale
  );
  const username =
    state.status === "ready" ? state.profile.username : user?.username;
  const openProfile = () => {
    if (!username) {
      return;
    }
    onClose();
    router.navigate({ pathname: "/users/[username]", params: { username } });
  };
  const surface = {
    backgroundColor: theme.backgroundAlt,
    borderColor: theme.cardBorder,
    boxShadow: isDark ? SURFACE_SHADOWS_DARK : SURFACE_SHADOWS,
  };
  const aura = state.status === "ready" ? state.profile.aura : null;
  const flame = getAuraFlameStyle(aura ?? 0);
  const account = (
    <>
      <View style={styles.actions}>
        {aura === null ? null : (
          <View
            accessibilityLabel={`Aura: ${aura}`}
            accessible
            style={[styles.aura, surface]}
          >
            <Flame
              size={20}
              color={flame.color}
              fill={flame.filled ? flame.color : "none"}
            />
            <View className="items-center justify-center">
              <Text style={[styles.auraLabel, { color: theme.dividerText }]}>
                Aura
              </Text>
              <Text style={[styles.auraValue, { color: theme.inputText }]}>
                {formatNumber(aura)}
              </Text>
            </View>
          </View>
        )}
        <View style={{ flexGrow: 1, flexBasis: 148 * fontScale }}>
          <AuthPrimaryButton
            icon={SquarePen}
            label="Create Post"
            onPress={() => {
              onClose();
              openPostComposer();
            }}
          />
        </View>
      </View>
      <View style={[styles.account, surface]}>
        {state.status === "ready" ? (
          <DrawerAccount
            profile={state.profile}
            onClose={onClose}
            onProfile={openProfile}
            stacked={stacked}
          />
        ) : null}
        {state.status === "loading" ? (
          <SidebarSkeleton section="profile" />
        ) : null}
        {state.status === "error" ? (
          <View style={styles.loading}>
            <Pressable
              accessibilityRole="button"
              onPress={onRetry}
              style={styles.metric}
            >
              <Text style={[styles.name, { color: theme.auxLink }]}>
                Retry profile
              </Text>
            </Pressable>
          </View>
        ) : null}
      </View>
    </>
  );
  return (
    <View style={[styles.root, { paddingLeft: insets.left }]}>
      <View
        style={[
          styles.header,
          {
            marginLeft: -insets.left,
            width,
            paddingLeft: insets.left + 12,
            paddingRight: width - drawerWidth + 12,
            paddingTop: insets.top + 12,
            height: insets.top + Math.max(112, Math.min(144, height * 0.16)),
          },
        ]}
      >
        <View pointerEvents="none" style={StyleSheet.absoluteFill}>
          <ProfileDrawerCover
            bannerUrl={
              state.status === "ready" ? state.profile.bannerUrl : null
            }
          />
          <LinearGradient
            colors={["transparent", theme.containerBg]}
            locations={[0.25, 1]}
            style={StyleSheet.absoluteFill}
          />
        </View>
        <Pressable
          accessibilityRole="link"
          style={{ marginRight: "auto" }}
          accessibilityLabel="Home"
          onPress={() => {
            onClose();
            if (pathname !== "/") {
              router.dismissTo("/");
            }
          }}
        >
          <Image source={asmLogo} contentFit="contain" style={styles.logo} />
        </Pressable>
        <IconButton3D
          icon={Info}
          size={40}
          iconSize={20}
          accessibilityLabel="About"
          onPress={() => {
            onClose();
            router.push({
              pathname: "/legal/[document]",
              params: { document: "about" },
            });
          }}
        />
        <IconButton3D
          icon={X}
          size={40}
          iconSize={20}
          accessibilityLabel="Close profile menu"
          onPress={onClose}
        />
      </View>
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[
          styles.scroll,
          { paddingLeft: insets.left, paddingRight: width - drawerWidth },
        ]}
        style={[styles.root, { width, marginLeft: -insets.left }]}
      >
        <DrawerPages
          username={username}
          bookmarks={state.status === "ready" ? state.bookmarkTotal : null}
          onClose={onClose}
          onProfile={openProfile}
        />
        {pinAccount ? null : account}
      </ScrollView>
      {pinAccount ? account : null}
      <View style={[styles.footer, { paddingBottom: insets.bottom + 16 }]}>
        <Pressable
          accessibilityRole="button"
          onPress={onLogout}
          style={({ pressed }) => [styles.logout, pressed && styles.subdued]}
        >
          <FooterButtonBackground />
          <LogOut size={18} color={isDark ? "#f87171" : "#dc2626"} />
          <Text style={[styles.name, { color: theme.dividerText }]}>
            Log out
          </Text>
        </Pressable>
        <AppearanceSwitch />
      </View>
    </View>
  );
}
const styles = StyleSheet.create({
  root: { flex: 1 },
  scroll: { flexGrow: 1, paddingBottom: 12 },
  header: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    padding: 12,
    gap: 8,
    overflow: "hidden",
  },
  logo: { width: 58, height: 44 },
  pages: { marginHorizontal: 12, gap: 4, paddingVertical: 4 },
  page: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    minHeight: 46,
  },
  label: { fontFamily: "SofiaProReg", fontSize: 16, flex: 1 },
  chip: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 99,
    borderWidth: 1,
  },
  actions: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 10,
    marginHorizontal: 12,
    marginTop: 4,
    marginBottom: 8,
  },
  auraLabel: {
    fontFamily: "SofiaProReg",
    fontSize: 12,
    lineHeight: 14,
    includeFontPadding: false,
  },
  auraValue: {
    fontFamily: "SofiaProBold",
    fontSize: 14,
    lineHeight: 16,
    includeFontPadding: false,
    fontVariant: ["tabular-nums"],
  },
  aura: {
    alignSelf: "stretch",
    justifyContent: "center",
    flexDirection: "row",
    gap: 6,
    borderWidth: 1,
    borderRadius: 16,
    paddingHorizontal: 10,
    minHeight: 44,
    alignItems: "center",
  },
  nameRow: { flexDirection: "row", alignItems: "center", gap: 5 },
  account: {
    marginHorizontal: 12,
    marginTop: 4,
    borderRadius: 16,
    paddingVertical: 4,
    borderWidth: 1,
  },
  identity: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 9,
    paddingVertical: 8,
  },
  identityLink: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    flex: 1,
  },
  avatar: { height: 40, width: 40, borderRadius: 12 },
  names: { flex: 1, gap: 2 },
  name: { fontSize: 14, fontFamily: "SofiaProMed" },
  small: { fontSize: 12, fontFamily: "SofiaProReg" },
  stats: {
    marginHorizontal: 6,
    marginBottom: 2,
    borderRadius: 12,
    borderWidth: 1,
  },
  columns: { flexDirection: "row" },
  column: { flex: 1, justifyContent: "center", gap: 2 },
  metric: { alignItems: "center", minHeight: 48, justifyContent: "center" },
  stacked: {
    flexDirection: "row-reverse",
    justifyContent: "space-between",
    paddingHorizontal: 12,
  },
  value: {
    fontFamily: "SofiaProMed",
    fontSize: 16,
    fontVariant: ["tabular-nums"],
  },
  loading: { minHeight: 112, alignItems: "center", justifyContent: "center" },
  footer: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    flexWrap: "wrap",
    gap: 8,
    paddingHorizontal: 16,
    paddingTop: 12,
  },
  logout: {
    minHeight: 44,
    flexDirection: "row",
    gap: 8,
    paddingHorizontal: 16,
    alignItems: "center",
  },
  subdued: { opacity: 0.55 },
  themeButton: {
    width: 44,
    height: 44,
    justifyContent: "center",
    alignItems: "center",
    borderRadius: 22,
  },
});
