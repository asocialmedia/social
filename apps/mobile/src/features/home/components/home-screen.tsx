import {
  discoveryFleetFeed,
  homeFeedTabs,
} from "@asm/ui/lib/home-feed-controls";
import type { DiscoveryFleetFeed } from "@asm/ui/lib/home-feed-controls";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useState } from "react";
// Root home page: mobile header, three visible feed slots (discovery / Latest /
// Following) with swipe navigation, and the guest auth bar docked
// at the bottom. Ports web ClientHome's tab mechanics: the remembered tab
// restores from SecureStore-backed memory (logged-in users default to For
// you, guests to Latest), Following prompts guests to log in, and every tab
// keeps its own cached pages and scroll position.
import { Animated, Easing, Platform, StyleSheet, View } from "react-native";
import Reanimated, {
  useAnimatedStyle,
  useSharedValue,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import {
  SidebarReveal,
  useSidebarBack,
} from "@/components/surface/sidebar-reveal";
import { useSessionContext } from "@/features/auth/state/session";
import { PostEditor } from "@/features/composer/components/post-editor";
import { useComposerStore } from "@/features/composer/state/composer-store";
import { FeedList } from "@/features/feed/components/feed-list";
import { FeedPager } from "@/features/feed/components/feed-pager";
import { FeedSkeleton } from "@/features/feed/components/feed-skeleton";
import { HEADER_BAR_HEIGHT } from "@/features/feed/lib/header-visibility";
import type { HomeTab } from "@/features/feed/state/tab-store";
import {
  HOME_TABS,
  isTabValue,
  resolveHomeTab,
} from "@/features/feed/state/tab-store";
import {
  useHomeTabMemoryReady,
  useTabStore,
} from "@/features/feed/state/tab-store-native";
import { useUnreadNotificationCount } from "@/features/notifications/state/use-unread-count";
import { useSearchStore } from "@/features/search/state/search-store";
import { haptic } from "@/lib/interaction/haptics";
import { useStartupPresented } from "@/lib/lifecycle/startup-context";
import { useScreenForeground } from "@/lib/lifecycle/use-screen-foreground";
import { useAppTheme } from "@/theme";

import { GuestAuthBar } from "./guest-auth-bar";
import { HomeFeedControls } from "./home-feed-controls";
import { HomeRightSidebar, HomeSidebarPlaceholder } from "./home-right-sidebar";
import { MobileBottomNav } from "./mobile-bottom-nav";
import { headerSlide, MobileHeader } from "./mobile-header";
import { useWarmFeeds } from "./use-warm-feeds";

// Moving a ScrollView's parent changes the local touch coordinates on Android.
// Only the controls and floating notices follow the bar. The pager never moves.
const followUp = headerSlide.interpolate({
  inputRange: [0, 1],
  outputRange: [0, -HEADER_BAR_HEIGHT],
});
const noticeOffset = headerSlide.interpolate({
  inputRange: [0, 1],
  outputRange: [HEADER_BAR_HEIGHT, 0],
});

export default function HomeScreen() {
  const { theme } = useAppTheme();
  const isFocused = useScreenForeground();
  const presented = useStartupPresented();
  const [warmNeighbors, setWarmNeighbors] = useState(false);
  useEffect(() => {
    if (!isFocused || !presented) {
      return;
    }
    const timer = setTimeout(() => setWarmNeighbors(true), 1500);
    return () => clearTimeout(timer);
  }, [isFocused, presented]);

  const { isPending, user } = useSessionContext();
  // A background session refresh keeps the cached account and layout visible.
  const showUser = Boolean(user);
  const isLoggedIn = showUser;
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const closeSidebar = useCallback(() => setSidebarOpen(false), []);
  useSidebarBack(sidebarOpen, closeSidebar);
  const memoryReady = useHomeTabMemoryReady();
  useWarmFeeds(
    isFocused && presented && warmNeighbors && memoryReady && !isPending,
    user?.id
  );
  const storedHome = useTabStore((state) =>
    user?.id ? state.homeByUserId[user.id] : state.home
  );
  const setHomeTab = useTabStore((state) => state.setHomeTab);
  // The bell badge polls here (the header is present on every signed-in
  // surface); the notifications screen reads the same store.
  const unreadCount = useUnreadNotificationCount(user?.id ?? null, showUser);
  // Web's shareable ?tab= URL (client-home reads searchParams): an explicit tab
  // param wins over remembered memory, so asocialmedia://?tab=following lands
  // on Following. The param is one-shot: it is persisted to tab memory and
  // cleared, so later in-app switches stick instead of the link winning every
  // render.
  const router = useRouter();
  const { tab: tabParam } = useLocalSearchParams<{ tab?: string | string[] }>();
  const rawTabParam = Array.isArray(tabParam) ? tabParam[0] : tabParam;
  const tab = resolveHomeTab(
    rawTabParam ?? null,
    isLoggedIn,
    storedHome,
    memoryReady
  );
  useEffect(() => {
    if (!memoryReady || !rawTabParam || (isPending && !user)) {
      return;
    }
    if (isTabValue(HOME_TABS, rawTabParam)) {
      setHomeTab(rawTabParam, user?.id);
    }
    router.setParams({ tab: undefined });
  }, [memoryReady, rawTabParam, setHomeTab, user, isPending, router]);
  const [rememberedDiscovery, setRememberedDiscovery] =
    useState<DiscoveryFleetFeed>("personalized");
  const discovery = discoveryFleetFeed(tab, rememberedDiscovery);
  if (discovery !== rememberedDiscovery) {
    setRememberedDiscovery(discovery);
  }
  const tabs = homeFeedTabs(discovery);
  // Web fixes both the guest banner and the bottom nav over the feed (the
  // feed pads its tail instead), so the dock floats over content on a
  // transparent backdrop rather than sitting in a solid band. Same here:
  // the banner sits at the bottom edge and rides a transform up above the
  // dock while it shows, dropping back down while the dock hides on scroll.
  const insets = useSafeAreaInsets();
  const [dockHeight, setDockHeight] = useState(56);
  const [dockHidden, setDockHidden] = useState(false);
  const [editorFocused, setEditorFocused] = useState(false);
  const [editorTouched, setEditorTouched] = useState(false);
  const [composerHeight, setComposerHeight] = useState(0);
  const composerScrollOffset = useSharedValue(0);
  const composerStyle = useAnimatedStyle(() => ({
    transform: [
      {
        translateY: -Math.min(
          HEADER_BAR_HEIGHT + composerHeight,
          composerScrollOffset.get()
        ),
      },
    ],
  }));
  const composerOpen = useComposerStore((state) => state.isOpen);
  if ((composerOpen || !isLoggedIn) && (editorFocused || editorTouched)) {
    setEditorFocused(false);
    setEditorTouched(false);
  }
  const [bannerHeight, setBannerHeight] = useState(90);
  const showGuestBar = !isPending && !user;
  const dockLift = dockHeight + insets.bottom + 20;
  // A transform, never a layout prop: tweening `bottom` or a margin runs on
  // the JS thread and re-lays out every frame, while translate runs natively
  // at 60fps. Same 220ms ease-out-cubic as the top bar and the dock, kicked
  // off on the same hide flip, so all three glide as one with zero layout
  // work. Tail padding never moves visible items, so it stays constant.
  // oxlint-disable-next-line react/hook-use-state -- single stable Animated.Value created once; driven by the effect below
  const [bannerLift] = useState(() => new Animated.Value(1));
  useEffect(() => {
    if (!showGuestBar) {
      return;
    }
    const anim = Animated.timing(bannerLift, {
      duration: 220,
      easing: Easing.out(Easing.cubic),
      toValue: dockHidden ? 0 : 1,
      useNativeDriver: Platform.OS !== "web",
    });
    anim.start();
    return () => {
      anim.stop();
    };
  }, [bannerLift, dockHidden, showGuestBar]);
  const bannerTranslate = bannerLift.interpolate({
    inputRange: [0, 1],
    outputRange: [0, -dockLift],
  });
  const feedBottomPad = showGuestBar ? bannerHeight + dockLift + 12 : dockLift;
  const activeIndex = Math.max(
    0,
    tabs.findIndex((entry) => entry.value === tab)
  );

  const handleTabChange = useCallback(
    (next: HomeTab) => {
      setHomeTab(next, user?.id);
    },
    [setHomeTab, user?.id]
  );

  const handleIndexChange = useCallback(
    (index: number) => {
      const def = homeFeedTabs(discovery)[index];
      if (def && def.value !== tab) {
        haptic();
        setHomeTab(def.value, user?.id);
      }
    },
    [discovery, setHomeTab, tab, user?.id]
  );

  // One editor survives every feed switch. Lists reserve its measured space;
  // the active list moves it on the UI thread, independently of horizontal paging.

  // Wait for tab memory before mounting the pager: mounting on the default
  // tab and then jumping to the remembered one slides the whole pager over,
  // which reads as a glitch.
  //
  // A storage timeout may release startup before the tab read settles.
  if (!memoryReady) {
    return (
      <View
        style={[
          styles.content,
          {
            backgroundColor: theme.containerBg,
            paddingTop: insets.top + HEADER_BAR_HEIGHT,
          },
        ]}
      >
        <FeedSkeleton count={4} />
      </View>
    );
  }

  return (
    <SidebarReveal
      side="right"
      open={sidebarOpen}
      enabled={false}
      onOpenChange={setSidebarOpen}
      placeholder={<HomeSidebarPlaceholder onClose={closeSidebar} />}
      sidebar={
        <HomeRightSidebar
          following={tab === "following"}
          onClose={closeSidebar}
        />
      }
    >
      <View style={[styles.root, { backgroundColor: theme.containerBg }]}>
        <Animated.View
          renderToHardwareTextureAndroid={isFocused}
          style={[styles.controls, { transform: [{ translateY: followUp }] }]}
        >
          <MobileHeader
            hideOnScroll={false}
            onSearchPress={() => useSearchStore.getState().open()}
            unreadCount={unreadCount}
            user={
              showUser && user
                ? {
                    avatarUrl: user.image ?? null,
                    id: user.id,
                    image: user.image ?? null,
                    username: user.username ?? user.name,
                  }
                : null
            }
          >
            <HomeFeedControls
              active={tab}
              discovery={discovery}
              onChange={handleTabChange}
              onOpenSidebar={() => setSidebarOpen(true)}
              userId={user?.id}
            />
          </MobileHeader>
        </Animated.View>
        <View
          pointerEvents="none"
          style={[
            styles.statusInset,
            { height: insets.top, backgroundColor: theme.containerBg },
          ]}
        />
        <FeedPager
          revealSidebar={tab === "personalized" && !sidebarOpen}
          activeIndex={activeIndex}
          onIndexChange={handleIndexChange}
          overlay={
            isLoggedIn && !composerOpen ? (
              <Animated.View
                pointerEvents="box-none"
                style={[
                  styles.composer,
                  { transform: [{ translateY: followUp }] },
                ]}
              >
                <Reanimated.View
                  collapsable={false}
                  renderToHardwareTextureAndroid={
                    isFocused &&
                    !editorFocused &&
                    composerHeight > 0 &&
                    composerHeight <= 176
                  }
                  onLayout={(event) =>
                    setComposerHeight(event.nativeEvent.layout.height)
                  }
                  onTouchStart={() => setEditorTouched(true)}
                  onTouchEnd={() => setEditorTouched(false)}
                  onTouchCancel={() => setEditorTouched(false)}
                  style={[
                    { backgroundColor: theme.containerBg },
                    composerStyle,
                  ]}
                >
                  <PostEditor
                    key={user?.id}
                    onFocusChange={setEditorFocused}
                    variant="feed"
                  />
                </Reanimated.View>
              </Animated.View>
            ) : null
          }
        >
          {tabs.map((def, index) => (
            // Neighbour tabs preload their data in the background so
            // switching lands on cached rows instead of a skeleton; only
            // the visible tab autoplays video and publishes viewability.
            // Public tabs fetch immediately as guest instead of waiting for
            // the session: first paint wins, and the session upgrade
            // re-keys (guest to user) and refetches with identity.
            <View
              collapsable={false}
              key={index === 0 ? "discovery" : def.value}
              style={styles.content}
            >
              {(index === 0
                ? (["personalized", "trending"] as const)
                : [def.value]
              ).map((variant) => (
                <View
                  key={variant}
                  collapsable={false}
                  style={[
                    styles.content,
                    variant !== def.value && styles.hiddenFeed,
                  ]}
                >
                  {(isLoggedIn && composerHeight === 0) ||
                  (!warmNeighbors &&
                    (index !== activeIndex || variant !== def.value)) ? null : (
                    <FeedList
                      active={
                        isFocused &&
                        index === activeIndex &&
                        variant === def.value
                      }
                      bottomInset={feedBottomPad}
                      editorActive={
                        index === activeIndex &&
                        (editorTouched || editorFocused || composerOpen)
                      }
                      enabled={
                        isFocused &&
                        variant === def.value &&
                        (index === activeIndex ||
                          (warmNeighbors &&
                            Math.abs(index - activeIndex) <= 1)) &&
                        // For you and Following are account-only; a guest sees the
                        // sign-in prompt in FeedList instead, and nothing is fetched.
                        (variant === "following" || variant === "personalized"
                          ? isLoggedIn
                          : true)
                      }
                      headerHeight={
                        HEADER_BAR_HEIGHT + (isLoggedIn ? composerHeight : 0)
                      }
                      noticeOffset={noticeOffset}
                      headerScrollOffset={composerScrollOffset}
                      key={`${variant}:${user?.id ?? "guest"}`}
                      userId={user?.id}
                      variant={variant}
                    />
                  )}
                </View>
              ))}
            </View>
          ))}
        </FeedPager>
        {showGuestBar ? (
          <Animated.View
            onLayout={(event) => {
              setBannerHeight(event.nativeEvent.layout.height);
            }}
            style={{
              bottom: 0,
              left: 0,
              pointerEvents: "box-none",
              position: "absolute",
              right: 0,
              transform: [{ translateY: bannerTranslate }],
              // Above the dock so it slides out underneath the banner.
              zIndex: 60,
            }}
          >
            <GuestAuthBar />
          </Animated.View>
        ) : null}
        <MobileBottomNav
          onHeightChange={setDockHeight}
          onHiddenChange={setDockHidden}
        />
      </View>
    </SidebarReveal>
  );
}

const styles = StyleSheet.create({
  composer: {
    left: 0,
    position: "absolute",
    right: 0,
    top: HEADER_BAR_HEIGHT,
    zIndex: 1,
  },
  content: {
    flex: 1,
  },
  hiddenFeed: { display: "none" },
  controls: {
    marginBottom: -HEADER_BAR_HEIGHT,
    zIndex: 10,
  },
  statusInset: {
    left: 0,
    position: "absolute",
    right: 0,
    top: 0,
    zIndex: 11,
  },
  root: {
    flex: 1,
  },
});
