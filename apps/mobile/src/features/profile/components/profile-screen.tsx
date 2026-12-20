import { useLocalSearchParams, useRouter } from "expo-router";
import * as SecureStore from "expo-secure-store";
import { ArrowLeft, Search, Settings, Share2 } from "lucide-react-native";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Animated, Pressable, StyleSheet, Text, View } from "react-native";
import type { LayoutChangeEvent } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Spinner3D } from "@/components/feedback/spinner-3d";
import { toast } from "@/components/feedback/toast";
import { RAIL_BUTTON } from "@/components/surface/recipes";
import { authClient } from "@/features/auth/lib/auth-client";
import { useSessionContext } from "@/features/auth/state/session";
import { FeedErrorState } from "@/features/feed/components/feed-error-state";
import { ProfileShareSheet } from "@/features/feed/components/share-sheet";
import {
  RailButton,
  RAIL_ICON_COLOR,
} from "@/features/gusts/components/rail-button";
import { createConversation } from "@/features/messages/lib/client";
import { useProfile, useProfileFeed } from "@/features/profile";
import { useSearchStore } from "@/features/search/state/search-store";
import { SettingsIconButton } from "@/features/settings/components/settings-ui";
import { getApiBaseUrl } from "@/lib/network/api-env";
import { useReconnect } from "@/lib/offline/use-reconnect";
import { useAppTheme } from "@/theme";

import {
  parseProfileTab,
  profileTabStorageKey,
} from "../lib/profile-tab-memory";
import type { ProfileViewTab } from "../lib/profile-tab-memory";
import { useExternalProfileActivity } from "../lib/use-external-profile-activity";
import { ProfileEditModal } from "./profile-edit-modal";
import { ProfileFeed } from "./profile-feed";
import { ProfileHeader } from "./profile-header";
import { ProfileSkeleton } from "./profile-skeleton";
import { ProfileTabs } from "./profile-tabs";

function LoadingProfile() {
  return (
    <View style={styles.center}>
      <Spinner3D size={56} />
      <Text style={styles.centerText}>Loading profile…</Text>
    </View>
  );
}

function usernameParam(value: string | string[] | undefined): string {
  if (typeof value === "string") {
    return value;
  }
  return value?.[0] ?? "";
}

export function ProfileScreen() {
  const params = useLocalSearchParams<{ username?: string }>();
  const username = usernameParam(params.username);
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { theme } = useAppTheme();
  const { user } = useSessionContext();
  const { profile, status, reload, refresh, follow, isFollowing } =
    useProfile(username);
  useReconnect(refresh);
  const [tab, setTab] = useState<ProfileViewTab>("posts");
  const [sharingProfile, setSharingProfile] = useState(false);
  const [editing, setEditing] = useState(false);
  // Set while the conversation is being created, so a second tap cannot open a
  // duplicate thread. The server is idempotent per pair, but two pushes would
  // still stack two identical screens.
  const [startingChat, setStartingChat] = useState(false);
  // Set while the follow mutation is in flight. The header disables its pill
  // meanwhile; the store-level in-flight guard in profile-state.ts ignores a
  // second toggle, this is the UI half of the same S0-4 fix.
  const [followPending, setFollowPending] = useState(false);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const value = await SecureStore.getItemAsync(
          profileTabStorageKey(username)
        );
        if (active) {
          setTab(parseProfileTab(value));
        }
      } catch {
        if (active) {
          setTab("posts");
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [username]);

  const selectTab = useCallback(
    (next: ProfileViewTab) => {
      if (!user && next !== "posts" && next !== "gusts" && next !== "media") {
        toast({
          description:
            "Log in to view Responses, Eddies, Amplified, and Media.",
          title: "Sign in required",
        });
        router.push("/(auth)/login");
        return;
      }
      setTab(next);
      void (async () => {
        try {
          await SecureStore.setItemAsync(profileTabStorageKey(username), next);
        } catch {
          // persistence is best effort
        }
      })();
    },
    [router, user, username]
  );

  const handleSwipeNavigate = useCallback(
    (direction: -1 | 1) => {
      const tabOrder: readonly ProfileViewTab[] = user
        ? ["posts", "gusts", "responses", "eddies", "amplified", "media"]
        : ["posts", "gusts", "media"];
      const currentIndex = tabOrder.indexOf(tab);
      const nextIndex = currentIndex + direction;
      if (nextIndex >= 0 && nextIndex < tabOrder.length) {
        selectTab(tabOrder[nextIndex]);
      }
    },
    [selectTab, tab, user]
  );
  const guestAllowed = useMemo(() => tab === "posts" || tab === "gusts", [tab]);
  const feed = useProfileFeed({
    enabled: Boolean(profile?.id) && (Boolean(user) || guestAllowed),
    tab,
    username,
  });
  // Bluesky amplifications and eddies, merged into those two tabs by the feed.
  let externalKind: "amplified" | "eddies" | null = null;
  if (tab === "amplified" || tab === "eddies") {
    externalKind = tab;
  }
  const external = useExternalProfileActivity(
    profile?.id ?? null,
    externalKind
  );

  // The tab strip sits inside the header, which the feed renders as its
  // ListHeaderComponent, so it scrolls away with the banner. Measuring its
  // resting offset lets the feed pin a copy of the strip to the top once the
  // header has scrolled past. Measured rather than hardcoded because the
  // header's length varies with the wrapped bio, the safe-area inset, and the
  // guest sign-in gate below it. Declared above the early returns below, since
  // hooks cannot be introduced after a conditional return.
  const [tabsRestingY, setTabsRestingY] = useState<number | null>(null);
  const handleTabsLayout = useCallback((event: LayoutChangeEvent) => {
    // Read the offset out of the event before calling setState, never inside
    // the updater. React invokes the updater later, during the render phase, by
    // which point the synthetic event has been released and nativeEvent is
    // null, so touching it there throws "Cannot read property 'layout' of
    // null". The updater also has to stay pure, and this keeps it free of the
    // event entirely.
    const next = event.nativeEvent.layout.y;
    setTabsRestingY((current) => (current === next ? current : next));
  }, []);

  // The back button only earns its place while the profile header is on screen.
  // Once the tabs pin, the strip is the thing worth the top band, and a back
  // arrow sitting beside it reads as a second, competing control. Fading it out
  // hands the space to the strip and keeps the top edge unambiguous. It fades
  // back in on the way up, so it is always there at rest.
  //
  // These three sit above the early returns below, since hooks declared after
  // them would only run once a profile has loaded and change hook order between
  // renders.
  const backOpacity = useMemo(() => new Animated.Value(1), []);
  // Tracked as plain state too because the fade runs on the native driver, so JS
  // cannot read the animated value back. Without it a hidden back button would
  // still swallow taps in its corner.
  const [backVisible, setBackVisible] = useState(true);
  const handleTabsPinChange = useCallback(
    (pinned: boolean) => {
      setBackVisible(!pinned);
      Animated.timing(backOpacity, {
        duration: 140,
        toValue: pinned ? 0 : 1,
        useNativeDriver: true,
      }).start();
    },
    [backOpacity]
  );

  // Only the header is gated. The tab preference is read from SecureStore
  // because it is the persisted value for this user, and a cold read costs a
  // frame, so the screen paints with the default tab first and corrects itself
  // when the read lands rather than holding a spinner for it.
  if (!username) {
    return <LoadingProfile />;
  }
  if (status === "loading") {
    return <ProfileSkeleton activeTab={tab} />;
  }
  if (status === "error" || !profile) {
    return (
      <View
        style={{ flex: 1, paddingTop: insets.top + 12, paddingHorizontal: 16 }}
      >
        <SettingsIconButton
          accessibilityLabel="Back"
          icon={ArrowLeft}
          size={40}
          iconSize={20}
          onPress={() =>
            router.canGoBack() ? router.back() : router.replace("/")
          }
        />
        <FeedErrorState
          message={
            username
              ? `Couldn't load the profile for @${username}. Check the username or try again.`
              : "Couldn't load this profile."
          }
          onRetry={reload}
        />
      </View>
    );
  }

  const own = user?.id === profile.id;
  const locked = !user && tab === "media";
  // Opening a thread from a profile. Web resolves this through its
  // `messages:new-conversation` custom event into the conversation list; a phone
  // has no single pane to switch, so it creates the conversation and pushes the
  // thread route directly. The key wrap is NOT done here: the thread screen runs
  // `ensureConversationKeys` on mount, which is what guarantees a wrapped key
  // exists for both members before the first send, and doing it here as well
  // would be a second implementation that could disagree about the epoch.
  const handleMessage = async () => {
    if (!user) {
      router.push("/(auth)/login");
      return;
    }
    if (!profile || startingChat) {
      return;
    }
    setStartingChat(true);
    // The guard is released on both the success and the failure path rather than
    // in a `finally`: the React Compiler cannot lower a `finally`, which makes it
    // silently skip optimizing the whole screen.
    try {
      const cookie = (await authClient.getCookie()) ?? undefined;
      const { conversation } = await createConversation(profile.id, {
        apiBase: getApiBaseUrl(),
        baseFetch: fetch,
        cookie,
      });
      router.push(`/messages/${conversation.id}`);
    } catch (error) {
      toast({
        description:
          error instanceof Error ? error.message : "Couldn't start chat",
        title: "Can't message",
        variant: "destructive",
      });
    }
    setStartingChat(false);
  };

  const handleFollow = async () => {
    if (!user) {
      router.push("/(auth)/login");
      return;
    }
    if (followPending) {
      return;
    }
    setFollowPending(true);
    try {
      await follow(!isFollowing);
      toast({
        description: `@${profile.username}`,
        title: isFollowing ? "Unfollowed" : "Following",
      });
    } catch {
      toast({
        description: "Please try again.",
        title: "Couldn’t update follow",
        variant: "destructive",
      });
    }
    setFollowPending(false);
  };

  // The pinned strip sits directly under the status bar, in the same band as
  // these buttons rather than below them. Reserving a separate 40px row for the
  // buttons left roughly a hundred pixels of dead space above the tab labels on a
  // notched device, and that row existed only to stop the two colliding. They do
  // not collide: the strip only becomes visible once the header has scrolled
  // away, and by then both floating buttons have faded out.
  const stickyTop = insets.top > 0 ? insets.top + 6 : 14;

  const topBar = (
    <View pointerEvents="box-none" style={[styles.topBar, { top: stickyTop }]}>
      <Animated.View
        pointerEvents={backVisible ? "auto" : "none"}
        style={{ opacity: backOpacity }}
      >
        <RailButton
          accessibilityLabel="Go back"
          size={40}
          onPress={() => {
            if (router.canGoBack()) {
              router.back();
              return;
            }
            router.replace("/");
          }}
        >
          <ArrowLeft color={RAIL_ICON_COLOR} size={20} />
        </RailButton>
      </Animated.View>
      <Animated.View
        pointerEvents={backVisible ? "auto" : "none"}
        style={{ opacity: backOpacity }}
      >
        <View style={styles.actionPill} accessibilityLabel="Profile actions">
          <Pressable
            accessibilityLabel="Search"
            accessibilityRole="button"
            onPress={() => useSearchStore.getState().open()}
            style={styles.pillButton}
          >
            <Search color={RAIL_ICON_COLOR} size={20} />
          </Pressable>
          <Pressable
            accessibilityLabel="Share profile"
            accessibilityRole="button"
            onPress={() => {
              setSharingProfile(true);
            }}
            style={styles.pillButton}
          >
            <Share2 color={RAIL_ICON_COLOR} size={20} />
          </Pressable>
          <Pressable
            accessibilityLabel="Settings"
            accessibilityRole="button"
            onPress={() => router.push(user ? "/settings" : "/(auth)/login")}
            style={styles.pillButton}
          >
            <Settings color={RAIL_ICON_COLOR} size={20} />
          </Pressable>
        </View>
      </Animated.View>
    </View>
  );

  const header = (
    <View style={styles.headerFrame}>
      <ProfileHeader
        canFollow={Boolean(user) && !own}
        canMessage={!own}
        followPending={followPending}
        isFollowing={isFollowing}
        isOwnProfile={own}
        onEdit={() => setEditing(true)}
        onFollow={() => {
          void handleFollow();
        }}
        onMessage={() => {
          void handleMessage();
        }}
        profile={profile}
      />
      <View onLayout={handleTabsLayout}>
        <ProfileTabs active={tab} onChange={selectTab} />
      </View>
      {locked ? (
        <View style={styles.gate}>
          <Text style={[styles.gateTitle, { color: theme.inputText }]}>
            Sign in to see this profile’s media
          </Text>
          <Pressable
            onPress={() => router.push("/(auth)/login")}
            style={styles.loginButton}
          >
            <Text style={styles.loginText}>Log in</Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );

  return (
    <View style={[styles.root, { backgroundColor: theme.containerBg }]}>
      <ProfileFeed
        external={external}
        feed={feed}
        header={header}
        isOwnProfile={own}
        locked={locked}
        onSwipeNavigate={handleSwipeNavigate}
        onTabsPinChange={handleTabsPinChange}
        // Pull-to-refresh, and it must be `refresh` rather than `reload`. The
        // two look interchangeable and are not: `reload` only marks the cache
        // entry stale and bumps a token, and the first-load effect bails on a
        // still-fresh entry, so a pull moments after opening a profile would
        // refresh the rows and leave the header exactly as it was - stale
        // follower counts and follow state behind a "Profile updated" pill.
        // `refresh` calls the loader directly (single-flighted, so a pull during
        // an in-flight load joins it rather than duplicating it).
        refreshProfile={refresh}
        // No safe-area padding here: the feed positions the pinned strip from
        // stickyTop, which is already derived from the inset. Adding paddingTop
        // as well counted the inset twice and pushed the tabs down.
        stickyTabs={<ProfileTabs active={tab} onChange={selectTab} />}
        stickyTop={stickyTop}
        tab={tab}
        tabsRestingY={tabsRestingY}
        topInset={insets.top}
        viewerId={user?.id ?? null}
      />
      {topBar}
      {sharingProfile ? (
        <ProfileShareSheet
          profile={profile}
          onClose={() => setSharingProfile(false)}
        />
      ) : null}
      {editing ? (
        <ProfileEditModal
          onClose={() => setEditing(false)}
          onSaved={reload}
          profile={profile}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  actionPill: {
    alignItems: "center",
    backgroundColor: RAIL_BUTTON.background,
    borderRadius: 9999,
    boxShadow: RAIL_BUTTON.shadows,
    flexDirection: "row",
    padding: 2,
  },
  center: {
    alignItems: "center",
    flex: 1,
    gap: 12,
    justifyContent: "center",
    padding: 24,
  },
  centerText: { fontFamily: "SofiaProReg", fontSize: 14 },

  gate: {
    alignItems: "center",
    gap: 12,
    justifyContent: "center",
    minHeight: 220,
    padding: 24,
  },
  gateTitle: { fontFamily: "SofiaProBold", fontSize: 18 },
  headerFrame: { position: "relative" },
  loginButton: {
    backgroundColor: "#f97316",
    borderRadius: 999,
    paddingHorizontal: 22,
    paddingVertical: 11,
  },
  loginText: { color: "#fff", fontFamily: "SofiaProMed", fontSize: 14 },
  pillButton: {
    alignItems: "center",
    borderRadius: 9999,
    height: 40,
    justifyContent: "center",
    width: 40,
  },

  root: { flex: 1 },
  topBar: {
    alignItems: "center",
    flexDirection: "row",
    height: 44,
    justifyContent: "space-between",
    left: 0,
    paddingHorizontal: 12,
    position: "absolute",
    right: 0,
    // top is supplied at the call site from the safe-area inset, so the bar
    // clears the notch and the punch-hole camera.
    // Above the pinned tab strip (zIndex 20). The strip is opaque and sits in the
    // same band, so a lower bar would be hidden behind it once it fades in.
    zIndex: 30,
  },
});
