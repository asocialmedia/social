import {
  isFeedPromotion,
  matchesAvoidedTopic,
  explorePostVisible,
} from "@asm/protocols/discovery";
import type { RecommendedAccount } from "@asm/protocols/discovery";
import { FlashList } from "@shopify/flash-list";
import type { FlashListRef, ViewToken } from "@shopify/flash-list";
import { Image } from "expo-image";
import type { NativeStackNavigationProp } from "expo-router";
import {
  useIsFocused,
  useLocalSearchParams,
  useNavigation,
  useRouter,
} from "expo-router";
import {
  ChevronRight,
  Clapperboard,
  Compass,
  Plus,
  RefreshCw,
} from "lucide-react-native";
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { Ref } from "react";
import type { ScrollViewInstance, ScrollViewProps } from "react-native";
import {
  useWindowDimensions,
  AppState,
  Animated,
  FlatList,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { GestureDetector } from "react-native-gesture-handler";
import {
  createAnimatedComponent,
  useAnimatedScrollHandler,
  useReducedMotion,
  useSharedValue,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { scheduleOnRN } from "react-native-worklets";

import noFollowImage from "@/assets/images/nofollow.png";
import noMediaImage from "@/assets/images/nomedia.png";
import { usePullToRefresh } from "@/components/feedback/use-pull-to-refresh";
import { Gradient3D } from "@/components/surface/gradient-3d";
import { HorizontalScroll } from "@/components/surface/horizontal-scroll";
import { iconButton } from "@/components/surface/recipes";
import { authClient } from "@/features/auth/lib/auth-client";
import { useInstall } from "@/features/auth/state/install";
import { useSessionContext } from "@/features/auth/state/session";
import { EddieScroll } from "@/features/eddies/components/eddie-scroll";
import { FeedPager } from "@/features/feed/components/feed-pager";
import { FeedMediaScope } from "@/features/feed/components/post-media";
import { getExternalPostView } from "@/features/feed/lib/external-post-view";
import { subscribeFeedReads } from "@/features/feed/lib/feed-events";
import { findUnseenRankedItems } from "@/features/feed/lib/feed-types";
import type { FeedPost } from "@/features/feed/lib/feed-types";
import {
  advanceOwnedHeader,
  nextFeedMotion,
  FEED_HIDE_AFTER,
  HEADER_BAR_HEIGHT,
  resetHeaderScroll,
  setHeaderHidden,
} from "@/features/feed/lib/header-visibility";
import type { FeedMotion } from "@/features/feed/lib/header-visibility";
import {
  setAutoplayPostId,
  setFeedMediaActive,
  setVisiblePostIds,
} from "@/features/feed/lib/visible-posts";
import { useExternalExclusions } from "@/features/feed/state/feed-source-store";
import {
  EXPLORE_TABS,
  resolveExploreTab,
  resolveExploreDiscoveryTab,
} from "@/features/feed/state/tab-store";
import type { ExploreTab } from "@/features/feed/state/tab-store";
import {
  useHomeTabMemoryReady,
  useTabStore,
} from "@/features/feed/state/tab-store-native";
import { useBlueskyFeed } from "@/features/feed/state/use-bluesky-feed";
import { useVisiblePosts } from "@/features/feed/state/use-visible-posts";
import { GuestAuthBar } from "@/features/home/components/guest-auth-bar";
import { MobileBottomNav } from "@/features/home/components/mobile-bottom-nav";
import {
  headerSlide,
  MobileHeader,
} from "@/features/home/components/mobile-header";
import { trackNetworkObservation } from "@/features/network/lib/network-learning";
import {
  EMPTY_EXPOSURES,
  useFeedExposures,
} from "@/features/network/state/feed-exposures";
import {
  learnNetworkSearch,
  useDiscoverySuggestions,
} from "@/features/network/state/use-discovery-suggestions";
import { useNetworkSettings } from "@/features/network/state/use-network-settings";
import { useNetworkSearch } from "@/features/search/state/use-network-search";
import { SettingsButton } from "@/features/settings/components/settings-ui";
import { SHOWS_SCROLL_INDICATOR } from "@/lib/layout/scroll-indicator";
import { mobileMark } from "@/lib/lifecycle/mobile-performance";
import { useStartupPresented } from "@/lib/lifecycle/startup-context";
import { logInfo, logWarn } from "@/lib/lifecycle/telemetry";
import { getApiBaseUrl } from "@/lib/network/api-env";
import {
  LOGIN_BUTTON_SHADOWS,
  LOGIN_BUTTON_SHADOWS_LIGHT,
  useAppTheme,
} from "@/theme";

import {
  ExploreApiError,
  blueskyAuthorToPeopleAccount,
  fetchExploreHeadPosts,
  fetchExploreData,
  mutateExploreFollow,
} from "../lib/explore-api";
import type { ExploreUser } from "../lib/explore-api";
import { selectExploreAutoplayPost } from "../lib/explore-autoplay";
import { exploreCache, exploreCacheKey } from "../lib/explore-cache";
import type { ExploreData } from "../lib/explore-cache";
import { hydrateExploreCache } from "../lib/explore-cache-native";
import {
  canApplyExploreUpdates,
  exploreDisplayStatus,
  exploreScrollReset,
  peopleDiscoveryStatus,
} from "../lib/explore-display-status";
import {
  interleaveExploreStream,
  keepExploreOrder,
} from "../lib/explore-interleave";
import {
  explorePages,
  exploreColumns,
  exploreDrawDistance,
} from "../lib/explore-navigation";
import { gustRailWidth } from "../lib/explore-skeleton-layout";
import { ExploreFeedControls } from "./explore-feed-controls";
import { ExploreGuestSearch } from "./explore-guest-search";
import { ExploreGustTile } from "./explore-gust-tile";
import { ExploreNetworkAccount } from "./explore-network-account";
import { ExplorePostCard } from "./explore-post-card";
import { ExploreCommunities, ExploreSearchField } from "./explore-search-parts";
import { LoadingGustTile, ExploreLoadingSkeleton } from "./explore-skeleton";
import { ExploreTrends } from "./explore-trends";
import { ExploreUserCard } from "./explore-user-card";
import { ExplorePeopleScreen } from "./people/explore-people-screen";
import { useRailImpressions } from "./use-rail-impressions";

type ExploreItem =
  | { kind: "post"; post: FeedPost }
  | { kind: "user"; user: ExploreUser }
  | { kind: "account"; account: RecommendedAccount };

const AnimatedExploreList = createAnimatedComponent(FlashList<ExploreItem>);
const MAINTAIN_POSITION = { disabled: true };
const RAIL_VIEWABILITY = { itemVisiblePercentThreshold: 70 };
const VIDEO_VIEWABILITY = {
  itemVisiblePercentThreshold: 70,
  minimumViewTime: 300,
};

function itemType(item: ExploreItem) {
  if (item.kind !== "post") {
    return item.kind;
  }
  return (
    item.post.attachments?.[0]?.type ?? (item.post.embeds ? "embed" : "text")
  );
}

function itemKey(item: ExploreItem): string {
  if (item.kind === "post") {
    return `post-${item.post.id}`;
  }
  if (item.kind === "account") {
    return `account-${item.account.source}-${item.account.id}`;
  }
  return `${item.kind}-${item.user.id}`;
}

// Mounting the masonry list and adjacent tabs together can stall the native push.
function useExplorePagerReady(focused: boolean) {
  const presented = useStartupPresented();
  const reduced = useReducedMotion();
  const navigation =
    useNavigation<NativeStackNavigationProp<ReactNavigation.RootParamList>>();
  const [ready, setReady] = useState(!presented || reduced);
  useLayoutEffect(() => {
    if (ready || !focused) {
      return;
    }
    const finish = () => {
      if (navigation.isFocused()) {
        setReady(true);
      }
    };
    const unsubscribe = navigation.addListener("transitionEnd", (event) => {
      if (!event.data.closing) {
        finish();
      }
    });
    // Replacements and interrupted pushes can skip the native completion event.
    const fallback = setTimeout(finish, 450);
    return () => {
      clearTimeout(fallback);
      unsubscribe();
    };
  }, [focused, navigation, ready]);
  return ready;
}

export function ExploreScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ tab?: string | string[] }>();
  const { isPending, user } = useSessionContext();
  const insets = useSafeAreaInsets();
  const isFocused = useIsFocused();
  const [dockHeight, setDockHeight] = useState(56);
  const { theme } = useAppTheme();
  const mobileHeaderUser = user
    ? { ...user, username: user.username ?? "unknown" }
    : null;
  const showGuestBar = !isPending && !user;
  const pagerReady = useExplorePagerReady(isFocused);
  const memoryReady = useHomeTabMemoryReady();
  const storedDiscovery = useTabStore((state) => state.exploreDiscovery);
  const storedExplore = useTabStore((state) => state.explore);
  const setExploreTab = useTabStore((state) => state.setExploreTab);
  const tabParam = Array.isArray(params.tab) ? params.tab[0] : params.tab;
  const activeTab = resolveExploreTab(
    tabParam ?? null,
    Boolean(user),
    storedExplore,
    memoryReady
  );
  useEffect(() => {
    if (isFocused) {
      resetHeaderScroll();
      return resetHeaderScroll;
    }
  }, [isFocused]);
  const followUp = headerSlide.interpolate({
    inputRange: [0, 1],
    outputRange: [0, -HEADER_BAR_HEIGHT],
  });
  const discovery = resolveExploreDiscoveryTab(
    activeTab,
    Boolean(user),
    storedDiscovery,
    memoryReady
  );
  const selectTab = useCallback(
    (next: ExploreTab) => {
      if (!EXPLORE_TABS.has(next)) {
        return;
      }
      resetHeaderScroll();
      setExploreTab(next, discovery);
      router.setParams({ tab: next });
    },
    [discovery, router, setExploreTab]
  );
  const pages = useMemo(() => explorePages(discovery), [discovery]);
  const activeIndex = pages.findIndex((page) => page.value === activeTab);
  const changeIndex = useCallback(
    (index: number) => {
      const tab = pages[index];
      if (tab) {
        selectTab(tab.value);
      }
    },
    [pages, selectTab]
  );
  return (
    <View style={[styles.root, { backgroundColor: theme.containerBg }]}>
      <Animated.View
        style={{
          zIndex: 4,
          backgroundColor: theme.containerBg,
          marginBottom: -HEADER_BAR_HEIGHT,
          transform: [{ translateY: followUp }],
        }}
      >
        <MobileHeader user={mobileHeaderUser} hideOnScroll={false} />
        <ExploreFeedControls
          pages={pages}
          active={activeTab}
          onChange={selectTab}
        />
        {showGuestBar && activeTab !== "people" ? <ExploreGuestSearch /> : null}
      </Animated.View>
      <View
        pointerEvents="none"
        style={{
          backgroundColor: theme.containerBg,
          position: "absolute",
          top: 0,
          left: 0,
          right: 0,
          height: insets.top,
          zIndex: 5,
        }}
      />
      {memoryReady && pagerReady ? (
        <FeedPager
          activeIndex={activeIndex}
          onIndexChange={changeIndex}
          publishOnSettle
        >
          {pages.map((tab, index) => {
            if (tab.value === "people") {
              return (
                <ExplorePeopleScreen
                  key={`people:${user?.id ?? "guest"}`}
                  isActive={isFocused && index === activeIndex}
                  enabled={isFocused && Math.abs(index - activeIndex) <= 1}
                  bottomInset={HEADER_BAR_HEIGHT + (showGuestBar ? 176 : 96)}
                />
              );
            }
            return (
              <ExploreTabContent
                key={`${tab.value}:${user?.id ?? "guest"}`}
                activeTab={tab.value}
                isActive={isFocused && index === activeIndex}
                enabled={isFocused && Math.abs(index - activeIndex) <= 1}
                selectTab={selectTab}
                bottomInset={HEADER_BAR_HEIGHT + (showGuestBar ? 176 : 96)}
              />
            );
          })}
        </FeedPager>
      ) : (
        <View style={{ paddingTop: HEADER_BAR_HEIGHT }}>
          <ExploreLoadingSkeleton tab={activeTab} />
        </View>
      )}
      {showGuestBar ? (
        <View
          pointerEvents="box-none"
          style={[styles.authDock, { bottom: dockHeight + insets.bottom + 12 }]}
        >
          <GuestAuthBar />
        </View>
      ) : null}
      <MobileBottomNav onHeightChange={setDockHeight} />
    </View>
  );
}

const EMPTY_ACCOUNTS: RecommendedAccount[] = [];

// A memoized People user row: the follow/open closures are stable per user,
// so scrolling and unrelated tab state never remount the card. Web never
// highlights these cards (its recommended count over an empty list is zero),
// so highlight stays off.
const PeopleUserRow = memo(
  ({
    onFollowUser,
    onOpenUser,
    user,
    viewerId,
  }: {
    onFollowUser: (userId: string, next: boolean) => Promise<void>;
    onOpenUser: (username: string) => void;
    user: ExploreUser;
    viewerId: string | undefined;
  }) => {
    const handleFollow = useCallback(
      (next: boolean) => onFollowUser(user.id, next),
      [onFollowUser, user.id]
    );
    const handlePress = useCallback(
      () => onOpenUser(user.username),
      [onOpenUser, user.username]
    );
    return (
      <ExploreUserCard
        canFollow={Boolean(viewerId) && viewerId !== user.id}
        onFollow={handleFollow}
        onPress={handlePress}
        reason={user.reason ?? user.reasons?.[0]}
        user={user}
      />
    );
  }
);
PeopleUserRow.displayName = "PeopleUserRow";

const EMPTY_DATA: ExploreData = {
  communities: [],
  gusts: [],
  nextCursor: null,
  posts: [],
  users: [],
};

const GustCard = memo(({ post, grid }: { post: FeedPost; grid?: boolean }) => {
  const router = useRouter();
  return (
    <ExploreGustTile
      post={post}
      isGrid={grid}
      onPress={() =>
        router.push({ params: { id: post.id }, pathname: "/gusts" })
      }
    />
  );
});

GustCard.displayName = "GustCard";

function renderRailGust({ item }: { item: FeedPost }) {
  return <GustCard post={item} />;
}

// FlatList injects its cells and ref into the returned element. Forward both
// to the scroll view so the gesture detector always has exactly one child.
function GustRailScroll(
  props: ScrollViewProps & { ref?: Ref<ScrollViewInstance> }
) {
  return (
    <HorizontalScroll>
      <ScrollView {...props} />
    </HorizontalScroll>
  );
}

function renderRailScroll(props: ScrollViewProps) {
  return <GustRailScroll {...props} />;
}

const PostCard = memo(
  ({ post, viewerId }: { post: FeedPost; viewerId?: string }) => {
    const router = useRouter();
    return (
      <ExplorePostCard
        post={post}
        viewerId={viewerId ?? null}
        onRequireLogin={() => router.push("/(auth)/login")}
        onPress={() =>
          router.push(
            post.external
              ? { params: { uri: post.id }, pathname: "/external-post" }
              : { params: { postId: post.id }, pathname: "/posts/[postId]" }
          )
        }
      />
    );
  }
);

PostCard.displayName = "PostCard";

const ExploreTabContent = memo(
  ({
    activeTab,
    isActive,
    enabled,
    selectTab,
    bottomInset,
  }: {
    activeTab: ExploreTab;
    isActive: boolean;
    enabled: boolean;
    selectTab: (tab: ExploreTab) => void;
    bottomInset: number;
  }) => {
    const router = useRouter();
    const { isPending, user } = useSessionContext();
    const viewerId = user?.id;
    const { width, height } = useWindowDimensions();
    const columns = exploreColumns(width, activeTab);
    const { runWithInstallToken } = useInstall();
    const { isDark, theme } = useAppTheme();
    const network = useNetworkSettings();
    const [search, setSearch] = useState("");
    const [deferredSearch, setDeferredSearch] = useState("");
    // Web fires the people search 300ms after typing settles.
    useEffect(() => {
      const timer = setTimeout(() => setDeferredSearch(search.trim()), 300);
      return () => clearTimeout(timer);
    }, [search]);
    const remoteSearch = useNetworkSearch(
      deferredSearch,
      "all",
      activeTab === "people" ? "user" : "post",
      isActive,
      true
    );
    const remote = useBlueskyFeed(
      activeTab === "for-you" ? "personalized" : "trending",
      enabled && isActive && !deferredSearch && activeTab !== "people",
      viewerId,
      false,
      {
        mixed: true,
        content: activeTab === "gusts" ? "video" : "all",
        surface: "explore",
      }
    );
    const remoteClips = useBlueskyFeed(
      "trending",
      enabled &&
        isActive &&
        !deferredSearch &&
        activeTab !== "gusts" &&
        activeTab !== "people",
      viewerId,
      false,
      { content: "video", surface: "explore", mixed: true }
    );
    // Web's useDiscoverySuggestions feeds the account cards in the stream,
    // for guests too, and it is the
    // whole People discovery body: web renders its accounts as the grid, with
    // no users endpoint behind it.
    const suggestionQuery = useDiscoverySuggestions(
      enabled && isActive && activeTab !== "gusts" && !deferredSearch
    );
    const suggestionAccounts = suggestionQuery.data?.accounts;
    const exposures = useFeedExposures(
      (state) => state.seen[network.viewer] ?? EMPTY_EXPOSURES
    );
    const apiBase = getApiBaseUrl();
    const cacheKey = exploreCacheKey(
      apiBase,
      viewerId,
      activeTab,
      `${network.scope}:${network.locale}:${deferredSearch}`
    );
    const mediaScope = `explore:${cacheKey}`;
    const mediaActive = useRef(isActive);
    const reportPosts = useVisiblePosts(viewerId, isActive);
    const visiblePosts = useRef<FeedPost[]>([]);
    const autoplayPost = useRef<string | null>(null);
    // Reuse the Explore list's minimum view time. An idle preload, a hidden page
    // or an offscreen rail must never generate delivery history.
    const observed = useRef(new WeakSet<FeedPost>());
    const recordPrepared = useCallback(
      (items: FeedPost[]) => {
        if (
          !viewerId ||
          !mediaActive.current ||
          AppState.currentState !== "active"
        ) {
          return;
        }
        const { data } = exploreCache.read(cacheKey);
        if (!data?.prefetched) {
          return;
        }
        for (const item of items) {
          if (
            !item.external &&
            item.networkRecommendationToken &&
            !observed.current.has(item) &&
            (data.posts.includes(item) || data.gusts.includes(item))
          ) {
            observed.current.add(item);
            mobileMark("warm.explore.impression", {
              rail: data.gusts.includes(item),
            });
            trackNetworkObservation(viewerId, item, "IMPRESSION");
          }
        }
      },
      [cacheKey, viewerId]
    );
    useEffect(() => {
      mediaActive.current = isActive;
      setFeedMediaActive(mediaScope, isActive);
      if (!isActive) {
        return;
      }
      recordPrepared(visiblePosts.current);
      setVisiblePostIds(new Set(visiblePosts.current.map((post) => post.id)));
      setAutoplayPostId(autoplayPost.current);
      return () => {
        mediaActive.current = false;
        setFeedMediaActive(mediaScope, false);
        setVisiblePostIds(new Set());
        setAutoplayPostId(null);
      };
    }, [isActive, mediaScope, recordPrepared]);
    const handleViewableItemsChanged = useCallback(
      ({ viewableItems }: { viewableItems: ViewToken<ExploreItem>[] }) => {
        const viewablePosts = viewableItems.flatMap(({ item, isViewable }) =>
          isViewable && item.kind === "post" ? [item.post] : []
        );
        reportPosts(
          viewablePosts.flatMap((post) =>
            post.external || post.isGust ? [] : [post.id]
          )
        );
        visiblePosts.current = viewablePosts;
        autoplayPost.current = selectExploreAutoplayPost(
          viewablePosts,
          autoplayPost.current
        );
        if (mediaActive.current) {
          recordPrepared(viewablePosts);
          setVisiblePostIds(new Set(viewablePosts.map((post) => post.id)));
          setAutoplayPostId(autoplayPost.current);
        }
      },
      [recordPrepared, reportPosts]
    );
    const resource = useSyncExternalStore(exploreCache.subscribe, () =>
      exploreCache.read(cacheKey)
    );
    const {
      communities,
      posts: asmPosts,
      users,
      gusts: asmGusts,
      nextCursor,
    } = resource.data ?? EMPTY_DATA;
    const eligible = useCallback(
      (post: FeedPost) =>
        network.ready &&
        (Boolean(deferredSearch) || !isFeedPromotion(post)) &&
        explorePostVisible(post, network.settings, exposures, deferredSearch),
      [network.ready, network.settings, exposures, deferredSearch]
    );
    const excluded = useExternalExclusions(viewerId ?? "guest");
    const sourcePosts = deferredSearch
      ? remoteSearch.bluesky.posts
      : remote.posts;
    const posts = useMemo(() => {
      const externalPosts = sourcePosts
        .filter(
          (post) =>
            !excluded.has(`post:${post.id}`) &&
            !excluded.has(`author:${post.author.id}`)
        )
        .map(getExternalPostView);
      return mixExplorePosts(asmPosts, externalPosts).filter(
        (post) =>
          eligible(post) &&
          (activeTab !== "gusts" ||
            post.attachments?.some((media) => media.type === "VIDEO"))
      );
    }, [activeTab, asmPosts, eligible, excluded, sourcePosts]);
    const gusts = useMemo(
      () =>
        mixExplorePosts(asmGusts, remoteClips.posts.map(getExternalPostView))
          .filter(
            (post) =>
              eligible(post) &&
              !post.moderated &&
              post.attachments?.some((media) => media.type === "VIDEO")
          )
          .slice(0, 32),
      [asmGusts, remoteClips.posts, eligible]
    );
    const loadingGusts =
      remoteClips.status === "loading" ||
      (!resource.data && !!resource.pending);
    const hasGustRail =
      (gusts.length > 0 || (loadingGusts && posts.length > 0)) &&
      activeTab !== "gusts" &&
      activeTab !== "people" &&
      !deferredSearch;
    const railIcon = iconButton(isDark);
    // Web's People discovery is the suggestions query alone: the accounts
    // are the body, so the status follows them and not the explore cache.
    const peopleDiscovery = activeTab === "people" && !deferredSearch;
    // Web's People search maps remote profiles to suggestion accounts and
    // drops authors matching the reader's avoided topics.
    const blueskyPeople = useMemo<RecommendedAccount[]>(() => {
      if (activeTab !== "people" || !deferredSearch) {
        return EMPTY_ACCOUNTS;
      }
      const avoided = network.settings.preferences.avoidedTopics;
      return remoteSearch.bluesky.profiles
        .filter(
          (author) =>
            !matchesAvoidedTopic(
              `${author.displayName} ${author.description ?? ""}`,
              author.labels,
              avoided
            )
        )
        .map(blueskyAuthorToPeopleAccount);
    }, [
      activeTab,
      deferredSearch,
      remoteSearch.bluesky.profiles,
      network.settings.preferences.avoidedTopics,
    ]);
    let blueskyStatus: typeof remote.status | undefined;
    if (!deferredSearch && activeTab !== "people") {
      blueskyStatus = remote.status;
    } else if (deferredSearch.length >= 2) {
      blueskyStatus = "success";
      if (remoteSearch.remoteLoading) {
        blueskyStatus = "loading";
      } else if (remoteSearch.remoteError) {
        blueskyStatus = "error";
      }
    }
    const accounts = suggestionAccounts ?? EMPTY_ACCOUNTS;
    const status = peopleDiscovery
      ? peopleDiscoveryStatus(
          accounts.length > 0,
          suggestionQuery.loading,
          suggestionQuery.error
        )
      : exploreDisplayStatus(
          posts.length > 0 ||
            users.length > 0 ||
            (activeTab === "people" && blueskyPeople.length > 0),
          resource,
          blueskyStatus
        );
    // A suggestions refetch reads like a refresh when cards are on screen.
    const refreshing = peopleDiscovery
      ? suggestionQuery.loading && accounts.length > 0
      : resource.pending === "refresh" ||
        remote.refreshing ||
        remoteClips.refreshing;
    const loadingMore = resource.pending === "append" || remote.loadingMore;
    const [retainedOrder, setRetainedOrder] = useState<string[]>([]);
    const [newItems, setNewItems] = useState<FeedPost[]>([]);
    const scrollViewRef = useRef<FlashListRef<ExploreItem>>(null);
    const restoredKey = useRef<string | null>(null);
    const [paintedKey, setPaintedKey] = useState<string | null>(null);
    const initialOffset = useMemo(
      () => exploreCache.scrollOffset(cacheKey),
      [cacheKey]
    );

    const load = useCallback(
      async (cursor: string | null, append: boolean, refresh = false) => {
        if (!viewerId && activeTab === "for-you") {
          return;
        }
        if (activeTab === "people" && !deferredSearch) {
          // Discovery renders the suggestions query, not a cached page.
          return;
        }
        const replacementMode = refresh ? "refresh" : "initial";
        if (!append && !refresh && exploreCache.isFresh(cacheKey)) {
          mobileMark("warm.explore.open", { tab: activeTab, hit: true });
          logInfo("explore.cache_hit", { tab: activeTab });
        }
        await exploreCache.load(
          cacheKey,
          async () => {
            logInfo("explore.page_request", {
              append,
              refresh,
              searching: Boolean(deferredSearch),
              tab: activeTab,
            });
            const options = {
              apiBase,
              cookie: await authClient.getCookie(),
              network: { ...network.request, surface: "explore" as const },
            };
            return fetchExploreData(activeTab, deferredSearch, cursor, options);
          },
          append ? "append" : replacementMode,
          cursor ?? undefined
        );
      },
      [activeTab, apiBase, cacheKey, deferredSearch, viewerId, network.request]
    );

    useEffect(() => {
      if (
        !network.ready ||
        (!enabled && !isActive) ||
        (isPending && !viewerId)
      ) {
        return;
      }
      let cancelled = false;
      void (async () => {
        await hydrateExploreCache();
        if (!cancelled) {
          void load(null, false);
        }
      })();
      return () => {
        cancelled = true;
      };
    }, [enabled, isActive, isPending, load, viewerId, network.ready]);

    const handleFollow = useCallback(
      async (userId: string, next: boolean) => {
        if (!viewerId) {
          router.push("/(auth)/login");
          throw new Error("Sign in to follow people");
        }
        const cookie = await authClient.getCookie();
        const result = await runWithInstallToken(
          () =>
            mutateExploreFollow(userId, next, {
              apiBase: getApiBaseUrl(),
              cookie,
            }),
          (value) => value instanceof ExploreApiError && value.status === 403
        );
        if (!result) {
          throw new Error("Follow request cancelled");
        }
        exploreCache.updateFollow(apiBase, viewerId, userId, result);
      },
      [apiBase, router, runWithInstallToken, viewerId]
    );

    // Buffer incoming posts while reading. Explore merges them silently at the top.
    const knownIdsRef = useRef<Set<string>>(new Set());
    const probeKeyRef = useRef("");
    const probeTab = activeTab;
    const probeSearch = deferredSearch;

    useEffect(() => {
      knownIdsRef.current = new Set(posts.map((post) => post.id));
    }, [posts]);

    useEffect(() => {
      if (
        !isActive ||
        refreshing ||
        (!viewerId && probeTab === "for-you") ||
        status !== "success" ||
        probeTab === "gusts" ||
        probeTab === "people" ||
        probeSearch
      ) {
        return;
      }
      let cancelled = false;
      const key = cacheKey;
      probeKeyRef.current = key;
      const probe = async () => {
        try {
          const headPosts = await fetchExploreHeadPosts(
            probeTab as "for-you" | "trending",
            {
              apiBase: getApiBaseUrl(),
              cookie: await authClient.getCookie(),
              network: { ...network.request, surface: "explore" as const },
            }
          );
          if (
            cancelled ||
            probeKeyRef.current !== key ||
            knownIdsRef.current.size === 0
          ) {
            return;
          }
          const unseen = findUnseenRankedItems(headPosts, knownIdsRef.current);
          if (unseen.length > 0) {
            setNewItems(unseen.filter(eligible));
          }
        } catch (error) {
          logWarn("explore.probe_failed", {
            reason: error instanceof Error ? error.message : String(error),
            tab: probeTab,
          });
        }
      };
      const unsubscribe = subscribeFeedReads(
        viewerId || undefined,
        "asm",
        probe,
        network.request.locale,
        undefined,
        exploreCache.read(key).fetchedAt
      );
      return () => {
        cancelled = true;
        unsubscribe();
      };
    }, [
      cacheKey,
      isActive,
      probeTab,
      probeSearch,
      refreshing,
      status,
      viewerId,
      network.request,
      eligible,
    ]);

    const [headKey, setHeadKey] = useState(cacheKey);
    if (headKey !== cacheKey) {
      setHeadKey(cacheKey);
      setNewItems([]);
      setRetainedOrder([]);
    }

    const refresh = useCallback(() => {
      setNewItems([]);
      setRetainedOrder([]);
      if (peopleDiscovery) {
        void suggestionQuery.refetch();
        return;
      }
      void load(null, false, true);
      if (deferredSearch) {
        remoteSearch.retry();
      } else {
        void remote.refresh();
        if (activeTab !== "gusts") {
          void remoteClips.refresh();
        }
      }
    }, [
      activeTab,
      deferredSearch,
      load,
      peopleDiscovery,
      remote,
      remoteClips,
      remoteSearch,
      suggestionQuery,
    ]);

    const handleCreateGust = () => {
      router.push(
        viewerId
          ? { params: { create: "true" }, pathname: "/gusts" }
          : "/(auth)/login"
      );
    };

    const mixedItems = useMemo<ExploreItem[]>(() => {
      if (activeTab === "people") {
        if (deferredSearch) {
          // Web's People search order: Bluesky accounts first, then people.
          return [
            ...blueskyPeople.map((account) => ({
              account,
              kind: "account" as const,
            })),
            ...users.map((person) => ({ kind: "user" as const, user: person })),
          ];
        }
        // Web's People discovery is the suggestions accounts alone: no user
        // cards, no posts, no highlight treatment.
        return accounts.map((account) => ({
          account,
          kind: "account" as const,
        }));
      }
      // Web's items memo: user cards in every sixth search slot, and the
      // next recommended account after every sixth post outside search.
      return interleaveExploreStream(
        posts,
        users,
        activeTab === "gusts" ? EMPTY_ACCOUNTS : accounts,
        Boolean(deferredSearch)
      );
    }, [accounts, activeTab, blueskyPeople, posts, deferredSearch, users]);

    const items = useMemo(
      () => keepExploreOrder(retainedOrder, mixedItems, itemKey),
      [mixedItems, retainedOrder]
    );
    const fetchMore = useCallback(() => {
      if (!isActive || refreshing || deferredSearch || activeTab === "people") {
        return;
      }
      const loadRemote =
        remote.hasMore &&
        !remote.error &&
        !remote.loadingMore &&
        !remote.sourceStatus;
      const loadLocal = nextCursor && !resource.pending && !resource.error;
      if (loadLocal || loadRemote) {
        setRetainedOrder(items.map(itemKey));
      }
      if (loadRemote) {
        void remote.fetchNext();
      }
      if (loadLocal) {
        void load(nextCursor, true);
      }
    }, [
      activeTab,
      deferredSearch,
      isActive,
      items,
      load,
      nextCursor,
      refreshing,
      remote,
      resource.pending,
      resource.error,
    ]);

    const scrollOffset = useSharedValue(initialOffset);
    const rail = useRailImpressions(
      Boolean(
        isActive &&
        hasGustRail &&
        resource.data?.prefetched &&
        paintedKey === cacheKey
      ),
      scrollOffset,
      HEADER_BAR_HEIGHT,
      recordPrepared
    );
    const pull = usePullToRefresh({
      offsetTop: HEADER_BAR_HEIGHT,
      failed: Boolean(resource.error || remote.error || remoteClips.error),
      onRefresh: refresh,
      refreshing,
      scrollOffset,
      updatedMessage: "Explore updated",
    });

    const { nativeScrollGesture } = pull;
    const renderScrollComponent = useCallback(
      (props: ScrollViewProps & { ref?: Ref<ScrollViewInstance> }) => (
        <GestureDetector gesture={nativeScrollGesture}>
          <ScrollView
            showsVerticalScrollIndicator={false}
            showsHorizontalScrollIndicator={false}
            {...props}
            removeClippedSubviews={false}
          />
        </GestureDetector>
      ),
      [nativeScrollGesture]
    );

    const [atTop, setAtTop] = useState(initialOffset === 0);
    const visibility = useSharedValue({
      baseline: initialOffset,
      hidden: false,
    });
    const reportPullOffset = pull.onScrollOffset;
    const endPull = pull.onScrollEndDrag;
    const saveOffset = useCallback(
      (offset: number) => {
        exploreCache.setScrollOffset(cacheKey, offset);
      },
      [cacheKey]
    );
    // Only edge crossings and the end of a drag/fling need the RN thread.
    const motion = useSharedValue<FeedMotion>("idle");
    const revealed = useSharedValue(false);
    const applyScrollReset = useCallback(
      (offset: number) => {
        const next = exploreScrollReset(offset);
        scrollOffset.set(next.offset);
        motion.set(next.motion);
        revealed.set(next.revealed);
        visibility.set({ baseline: next.offset, hidden: next.hidden });
        setAtTop(next.atTop);
        reportPullOffset(next.offset);
      },
      [motion, reportPullOffset, revealed, scrollOffset, visibility]
    );
    const trackedScrollKey = useRef(cacheKey);
    useEffect(() => {
      if (trackedScrollKey.current === cacheKey) {
        return;
      }
      trackedScrollKey.current = cacheKey;
      applyScrollReset(initialOffset);
      if (isActive) {
        resetHeaderScroll(initialOffset);
      }
    }, [applyScrollReset, cacheKey, initialOffset, isActive]);
    useEffect(() => {
      if (!isActive) {
        motion.set("idle");
        revealed.set(false);
        return;
      }
      motion.set("idle");
      revealed.set(false);
      visibility.set({ baseline: scrollOffset.get(), hidden: false });
      return () => {
        motion.set("idle");
        revealed.set(false);
      };
    }, [isActive, motion, revealed, scrollOffset, visibility]);
    const publishHeader = useCallback((hidden: boolean) => {
      if (mediaActive.current) {
        setHeaderHidden(hidden);
      }
    }, []);
    const handleContentScroll = useAnimatedScrollHandler({
      onBeginDrag: (event) => {
        motion.set("drag");
        revealed.set(false);
        visibility.set({
          ...visibility.get(),
          baseline: Math.max(0, event.contentOffset.y),
        });
      },
      onMomentumBegin: () =>
        motion.set(nextFeedMotion(motion.get(), "beginMomentum")),
      onEndDrag: (event) => {
        motion.set(nextFeedMotion(motion.get(), "endDrag"));
        scheduleOnRN(saveOffset, event.contentOffset.y);
        scheduleOnRN(endPull);
      },
      onMomentumEnd: (event) => {
        if (motion.get() === "drag") {
          return;
        }
        motion.set("idle");
        scheduleOnRN(saveOffset, event.contentOffset.y);
      },
      onScroll: (event) => {
        const offset = event.contentOffset.y;
        const previous = scrollOffset.get();
        scrollOffset.set(offset);
        if (isActive) {
          const state = { ...visibility.get() };
          const previousHidden = state.hidden;
          revealed.set(
            advanceOwnedHeader(
              state,
              offset,
              FEED_HIDE_AFTER,
              motion.get(),
              revealed.get()
            )
          );
          visibility.set(state);
          if (state.hidden !== previousHidden) {
            scheduleOnRN(publishHeader, state.hidden);
          }
        }
        if ((offset === 0) !== (previous === 0)) {
          scheduleOnRN(setAtTop, offset === 0);
        }
        if (offset <= 0 || previous <= 0) {
          scheduleOnRN(reportPullOffset, offset);
        }
      },
    });

    const openUser = useCallback(
      (username: string) => {
        router.push({
          params: { username },
          pathname: "/users/[username]",
        });
      },
      [router]
    );

    const renderItem = useCallback(
      ({ item }: { item: ExploreItem }) => {
        if (item.kind === "account") {
          return <ExploreNetworkAccount account={item.account} />;
        }
        if (item.kind === "post") {
          return activeTab === "gusts" ? (
            <GustCard grid post={item.post} />
          ) : (
            <EddieScroll value={scrollViewRef}>
              <PostCard post={item.post} viewerId={viewerId} />
            </EddieScroll>
          );
        }
        return (
          <PeopleUserRow
            onFollowUser={handleFollow}
            onOpenUser={openUser}
            user={item.user}
            viewerId={viewerId}
          />
        );
      },
      [activeTab, handleFollow, openUser, viewerId]
    );
    // The list's cell renderer, stable across renders so FlashList can reuse
    // cells; an inline closure here re-created every visible cell each render.
    const renderCell = useCallback(
      ({ item, index }: { item: ExploreItem; index: number }) => (
        <View
          style={[
            styles.gridCell,
            index < columns && index % 2 === 1 && { paddingTop: 20 },
          ]}
        >
          {renderItem({ item })}
        </View>
      ),
      [columns, renderItem]
    );

    const acceptRemote = remote.acceptNew;
    const hasUpdates = newItems.length > 0 || remote.newItems.length > 0;
    useEffect(() => {
      if (
        !hasUpdates ||
        !atTop ||
        !isActive ||
        refreshing ||
        deferredSearch ||
        activeTab === "gusts" ||
        activeTab === "people"
      ) {
        return;
      }
      const frame = requestAnimationFrame(() => {
        if (!canApplyExploreUpdates(isActive, refreshing, scrollOffset.get())) {
          return;
        }
        setRetainedOrder([]);
        acceptRemote();
        if (newItems.length) {
          exploreCache.prepend(cacheKey, newItems.filter(eligible));
          setNewItems([]);
        }
      });
      return () => cancelAnimationFrame(frame);
    }, [
      acceptRemote,
      activeTab,
      atTop,
      cacheKey,
      deferredSearch,
      eligible,
      hasUpdates,
      isActive,
      newItems,
      refreshing,
      scrollOffset,
    ]);

    const submitSearchLearning = useCallback(() => {
      // Web learns the query when the reader submits the people search.
      void learnNetworkSearch(viewerId ?? "guest", search);
    }, [search, viewerId]);

    const header = (
      <View style={{ marginHorizontal: activeTab === "people" ? -16 : -8 }}>
        {viewerId && width >= 768 && activeTab !== "gusts" ? (
          <ExploreSearchField
            fetching={
              Boolean(deferredSearch) &&
              (resource.pending !== null ||
                (activeTab === "people" && remoteSearch.remoteLoading))
            }
            onChange={setSearch}
            onSubmit={activeTab === "people" ? submitSearchLearning : undefined}
            value={search}
          />
        ) : null}
        {width >= 1280 &&
        activeTab === "trending" &&
        isActive &&
        network.ready &&
        !deferredSearch ? (
          <ExploreTrends
            scope={JSON.stringify([viewerId, network.scope, network.locale])}
          />
        ) : null}
        {remote.error || remoteSearch.remoteError ? (
          <View className="gap-2 p-3">
            <Text style={{ color: theme.dividerText }}>
              {activeTab === "people"
                ? "Network search is temporarily unavailable."
                : "Some networks are unavailable. Showing available results."}
            </Text>
            <SettingsButton
              tone="gray"
              label="Retry networks"
              onPress={() => {
                void remote.refresh();
                remoteSearch.retry();
              }}
            />
          </View>
        ) : null}
        {activeTab === "people" ? (
          <ExplorePeopleHeader
            loggedIn={Boolean(viewerId)}
            onRefresh={refresh}
            refreshing={refreshing}
          />
        ) : null}
        {activeTab === "people" &&
        !deferredSearch &&
        suggestionQuery.data?.partial ? (
          <View className="gap-2 p-3">
            <Text style={{ color: theme.dividerText, fontSize: 12 }}>
              Some network suggestions are temporarily unavailable.
            </Text>
          </View>
        ) : null}
        {hasGustRail ? (
          <View
            accessibilityLabel="Trending Gusts"
            style={styles.gustRail}
            testID="explore-gusts-rail"
            onLayout={rail.handleRail}
          >
            <View style={styles.railHeading}>
              <View style={styles.railTitleRow}>
                {/* Web's `icon-btn-3d size-9 rounded-xl` icon well. */}
                <View
                  style={[
                    styles.railIconWell,
                    {
                      backgroundColor: railIcon.background,
                      boxShadow: railIcon.shadows,
                    },
                  ]}
                >
                  <Clapperboard color="#f97316" size={18} />
                </View>
                <View style={styles.railTitleGroup}>
                  <Text
                    style={[styles.sectionTitle, { color: theme.inputText }]}
                  >
                    Trending Gusts
                  </Text>
                  <Text
                    numberOfLines={1}
                    style={[styles.railSubtitle, { color: theme.dividerText }]}
                  >
                    Taking off across your networks
                  </Text>
                </View>
              </View>
              <Pressable
                accessibilityLabel="See all Gusts"
                accessibilityRole="button"
                hitSlop={8}
                onPress={() => selectTab("gusts")}
              >
                <View style={styles.seeAllRow}>
                  <Text style={[styles.seeAll, { color: "#f97316" }]}>
                    See all
                  </Text>
                  <ChevronRight color="#f97316" size={14} />
                </View>
              </Pressable>
            </View>
            <FlatList
              horizontal
              contentContainerStyle={styles.gustRow}
              data={gusts}
              onLayout={rail.handleTiles}
              onViewableItemsChanged={rail.handleViewableItemsChanged}
              viewabilityConfig={RAIL_VIEWABILITY}
              initialNumToRender={Math.ceil(width / gustRailWidth(width)) + 1}
              keyExtractor={(gust) => gust.id}
              maxToRenderPerBatch={4}
              renderItem={renderRailGust}
              renderScrollComponent={renderRailScroll}
              showsHorizontalScrollIndicator={false}
              style={{ height: (gustRailWidth(width) * 16) / 9 }}
              windowSize={5}
              ListFooterComponent={
                loadingGusts && gusts.length < 4 ? (
                  <View className="flex-row gap-3">
                    {["a", "b", "c", "d"].slice(gusts.length).map((key) => (
                      <LoadingGustTile key={key} />
                    ))}
                  </View>
                ) : undefined
              }
            />
          </View>
        ) : null}
        {deferredSearch && communities.length > 0 && activeTab !== "people" ? (
          <ExploreCommunities communities={communities} />
        ) : null}
        {hasGustRail && items.length > 0 ? (
          <View style={[styles.railTitleRow, styles.moreHeading]}>
            <View
              style={[
                styles.railIconWell,
                {
                  backgroundColor: railIcon.background,
                  boxShadow: railIcon.shadows,
                },
              ]}
            >
              <Compass color="#f97316" size={18} />
            </View>
            <View style={styles.railTitleGroup}>
              <Text
                accessibilityRole="header"
                style={[styles.sectionTitle, { color: theme.inputText }]}
              >
                More to explore
              </Text>
              <Text
                numberOfLines={1}
                style={[styles.railSubtitle, { color: theme.dividerText }]}
              >
                Discover posts and people
              </Text>
            </View>
          </View>
        ) : null}
      </View>
    );

    let empty: React.ReactNode = null;
    if (activeTab === "for-you" && !viewerId && !isPending) {
      empty = (
        <ExploreAuthPrompt onLogin={() => router.push("/(auth)/login")} />
      );
    } else if (!network.ready && network.error) {
      // Web's first branch: without feed preferences nothing can be ranked,
      // so the reader retries the preferences rather than the feed.
      empty = (
        <View style={styles.errorState}>
          <Text style={[styles.errorText, { color: theme.errorBannerText }]}>
            We couldn’t load your feed preferences. Please try again.
          </Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              void network.refetch();
            }}
            style={styles.refreshButton}
          >
            <Text style={styles.refreshText}>Retry</Text>
          </Pressable>
        </View>
      );
    } else if (status === "loading" && !items.length) {
      // FlashList can take a layout pass to mount its empty slot. Paint the
      // initial grid directly and keep it up until the first cells are ready.
      return (
        <View
          style={{ flex: 1, paddingTop: HEADER_BAR_HEIGHT, overflow: "hidden" }}
        >
          {isActive ? <ExploreLoadingSkeleton tab={activeTab} /> : null}
        </View>
      );
    } else if (status === "error") {
      const message = errorMessageFor(activeTab);
      empty = (
        <View style={styles.errorState}>
          <Text style={[styles.errorText, { color: theme.errorBannerText }]}>
            {message}
          </Text>
          <Pressable
            accessibilityRole="button"
            onPress={refresh}
            style={styles.refreshButton}
          >
            <Text style={styles.refreshText}>Retry</Text>
          </Pressable>
        </View>
      );
    } else if (items.length === 0) {
      empty = (
        <ExploreEmptyState
          activeTab={activeTab}
          loggedIn={Boolean(viewerId)}
          onCreate={handleCreateGust}
          search={deferredSearch}
        />
      );
    }

    let footer: React.ReactNode = null;
    if (resource.error && status === "success") {
      footer = (
        <View style={styles.errorState}>
          <Text style={[styles.errorText, { color: theme.errorBannerText }]}>
            {activeTab === "gusts"
              ? "Some Gusts couldn’t load. Please try again in a moment."
              : "Some recommendations couldn’t load. Please try again in a moment."}
          </Text>
          <Pressable
            accessibilityRole="button"
            onPress={refresh}
            style={styles.refreshButton}
          >
            <Text style={styles.refreshText}>Retry</Text>
          </Pressable>
        </View>
      );
    } else if (loadingMore) {
      footer = <ExploreLoadingSkeleton continuation tab={activeTab} />;
    }

    return (
      <FeedMediaScope.Provider value={mediaScope}>
        <GestureDetector gesture={pull.gesture}>
          <View style={styles.listWrap}>
            <View style={{ flex: 1 }} onLayout={rail.handleViewport}>
              <AnimatedExploreList
                showsHorizontalScrollIndicator={false}
                key={cacheKey}
                ref={scrollViewRef}
                renderScrollComponent={renderScrollComponent}
                data={empty ? [] : items}
                drawDistance={exploreDrawDistance(height, isActive)}
                masonry
                numColumns={columns}
                optimizeItemArrangement={false}
                getItemType={itemType}
                keyExtractor={itemKey}
                contentContainerStyle={{
                  paddingBottom: bottomInset,
                  paddingHorizontal: activeTab === "people" ? 16 : 8,
                  paddingTop: HEADER_BAR_HEIGHT + (hasGustRail ? 0 : 16),
                }}
                keyboardShouldPersistTaps="handled"
                maintainVisibleContentPosition={MAINTAIN_POSITION}
                onLoad={() => {
                  setPaintedKey(cacheKey);
                  if (!items.length || restoredKey.current === cacheKey) {
                    return;
                  }
                  restoredKey.current = cacheKey;
                  const offset = initialOffset;
                  if (offset > 0) {
                    applyScrollReset(offset);
                    scrollViewRef.current?.scrollToOffset({
                      animated: false,
                      offset,
                    });
                  }
                }}
                onViewableItemsChanged={handleViewableItemsChanged}
                viewabilityConfig={VIDEO_VIEWABILITY}
                onEndReached={fetchMore}
                onEndReachedThreshold={2}
                onScroll={handleContentScroll}
                scrollEventThrottle={16}
                showsVerticalScrollIndicator={SHOWS_SCROLL_INDICATOR}
                ListHeaderComponent={header ?? undefined}
                ListEmptyComponent={empty ?? undefined}
                ListFooterComponent={footer ?? undefined}
                renderItem={renderCell}
              />
              {isActive &&
              !empty &&
              items.length > 0 &&
              paintedKey !== cacheKey ? (
                <View
                  pointerEvents="none"
                  style={[
                    StyleSheet.absoluteFill,
                    {
                      paddingTop: HEADER_BAR_HEIGHT,
                      backgroundColor: theme.containerBg,
                      overflow: "hidden",
                    },
                  ]}
                >
                  <ExploreLoadingSkeleton tab={activeTab} />
                </View>
              ) : null}
            </View>
            {pull.loader}
          </View>
        </GestureDetector>
      </FeedMediaScope.Provider>
    );
  }
);

ExploreTabContent.displayName = "ExploreTabContent";

function ExploreAuthPrompt({ onLogin }: { onLogin: () => void }) {
  const { isDark, theme } = useAppTheme();
  return (
    <View style={styles.authPrompt}>
      <Image
        contentFit="contain"
        source={noFollowImage}
        style={styles.authPromptImage}
      />
      <Text style={[styles.authPromptTitle, { color: theme.inputText }]}>
        Log in to see your feed
      </Text>
      <Text style={[styles.authPromptBody, { color: theme.dividerText }]}>
        Sign in to see fleets curated just for you.
      </Text>
      <Pressable
        onPress={onLogin}
        style={({ pressed }) => [
          styles.createButton,
          { opacity: pressed ? 0.88 : 1 },
        ]}
      >
        <Gradient3D
          colors={["#ff9500", "#e65500"]}
          radius={8}
          shadows={isDark ? LOGIN_BUTTON_SHADOWS : LOGIN_BUTTON_SHADOWS_LIGHT}
          style={styles.createButtonSurface}
        >
          <Text style={styles.createButtonText}>Log in</Text>
        </Gradient3D>
      </Pressable>
    </View>
  );
}

function peopleEmptyHint(search: string, loggedIn: boolean): string {
  if (search) {
    return "Try a different name or @username";
  }
  if (loggedIn) {
    return "Follow more people or post with tags to get personalized suggestions.";
  }
  return "Check back later for people trending on asocialmedia.";
}

function ExploreEmptyState({
  activeTab,
  loggedIn,
  onCreate,
  search,
}: {
  activeTab: ExploreTab;
  loggedIn: boolean;
  onCreate: () => void;
  search: string;
}) {
  const { isDark, theme } = useAppTheme();
  if (activeTab === "gusts") {
    return (
      <View style={styles.empty}>
        <Image
          contentFit="contain"
          source={noMediaImage}
          style={styles.emptyImage}
        />
        <Text style={[styles.emptyTitle, { color: theme.inputText }]}>
          No Gusts yet
        </Text>
        <Text style={[styles.emptyBody, { color: theme.dividerText }]}>
          Explore short-form video clips or share your own high-energy video
          with the community!
        </Text>
        <Pressable
          onPress={onCreate}
          style={({ pressed }) => [
            styles.createButton,
            { opacity: pressed ? 0.88 : 1 },
          ]}
        >
          <Gradient3D
            colors={["#ff9500", "#e65500"]}
            radius={8}
            shadows={isDark ? LOGIN_BUTTON_SHADOWS : LOGIN_BUTTON_SHADOWS_LIGHT}
            style={styles.createButtonSurface}
          >
            <Plus color="#ffffff" size={16} />
            <Text style={styles.createButtonText}>Create the First Gust</Text>
          </Gradient3D>
        </Pressable>
      </View>
    );
  }
  if (activeTab === "people") {
    return (
      <View style={styles.empty}>
        <Image
          contentFit="contain"
          source={noFollowImage}
          style={styles.emptyImage}
        />
        <Text style={[styles.emptyTitle, { color: theme.inputText }]}>
          {search ? `No people found for "${search}"` : "No suggestions yet"}
        </Text>
        <Text style={[styles.emptyBody, { color: theme.dividerText }]}>
          {peopleEmptyHint(search, loggedIn)}
        </Text>
      </View>
    );
  }
  return (
    <View style={styles.empty}>
      <Image
        contentFit="contain"
        source={noFollowImage}
        style={styles.emptyImage}
      />
      <Text style={[styles.emptyTitle, { color: theme.inputText }]}>
        {search ? `No results for "${search}"` : "Nothing here yet"}
      </Text>
      <Text style={[styles.emptyBody, { color: theme.dividerText }]}>
        {search
          ? "Try a different name or topic"
          : "Follow people to see their fleets here."}
      </Text>
    </View>
  );
}

function ExplorePeopleHeader({
  loggedIn,
  onRefresh,
  refreshing,
}: {
  loggedIn: boolean;
  onRefresh: () => void;
  refreshing: boolean;
}) {
  const { theme } = useAppTheme();
  return (
    <View style={styles.peopleHeader}>
      <View style={styles.peopleHeading}>
        <Text style={[styles.peopleHeadingText, { color: theme.inputText }]}>
          {loggedIn ? "Recommended for you" : "Trending people"}
        </Text>
        {loggedIn ? (
          <Pressable
            accessibilityLabel="Refresh suggestions"
            accessibilityRole="button"
            accessibilityState={{ disabled: refreshing }}
            disabled={refreshing}
            onPress={onRefresh}
            style={({ pressed }) => [
              styles.refreshButton,
              styles.refreshPill,
              pressed && !refreshing ? styles.keyPressed : null,
            ]}
          >
            <RefreshCw
              color={refreshing ? theme.dividerText : "#f97316"}
              size={14}
            />
            <Text
              style={[
                styles.refreshText,
                { color: refreshing ? theme.dividerText : "#f97316" },
              ]}
            >
              Refresh
            </Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

function errorMessageFor(tab: ExploreTab): string {
  if (tab === "people") {
    return "An error occurred while loading people.";
  }
  if (tab === "gusts") {
    return "Couldn’t load Gusts right now. Please try again.";
  }
  return "We couldn’t load recommendations right now. Please try again in a moment.";
}

const styles = StyleSheet.create({
  authDock: {
    left: 0,
    position: "absolute",
    right: 0,
    zIndex: 60,
  },
  authPrompt: {
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 24,
    paddingVertical: 40,
  },
  authPromptBody: {
    fontFamily: "SofiaProReg",
    fontSize: 13,
    textAlign: "center",
  },
  authPromptImage: { height: 128, width: 160 },
  authPromptTitle: { fontFamily: "SofiaProBold", fontSize: 16 },

  createButton: {
    alignItems: "center",
    marginTop: 4,
  },
  createButtonSurface: {
    flexDirection: "row",
    gap: 8,
    minHeight: 36,
    paddingHorizontal: 14,
  },
  createButtonText: {
    color: "#ffffff",
    fontFamily: "SofiaProBold",
    fontSize: 13,
  },
  empty: {
    alignItems: "center",
    gap: 10,
    justifyContent: "center",
    minHeight: 260,
    padding: 24,
  },
  emptyBody: {
    fontFamily: "SofiaProReg",
    fontSize: 13,
    maxWidth: 320,
    textAlign: "center",
  },
  emptyImage: { height: 120, width: 160 },
  emptyTitle: { fontFamily: "SofiaProMed", fontSize: 15, textAlign: "center" },
  errorState: { paddingHorizontal: 16, paddingVertical: 32 },
  errorText: { fontFamily: "SofiaProReg", fontSize: 14, textAlign: "center" },
  gridCell: { paddingHorizontal: 8 },
  gustRail: {
    gap: 12,
    marginBottom: 24,
    marginTop: 16,
  },
  gustRow: { gap: 12, paddingHorizontal: 16 },
  keyPressed: {
    transform: [{ translateY: 1 }],
  },
  // The pull shifts this view, so the scroll needs to be allowed to fill it
  // and the wrapper needs a positioning context for the absolutely-placed
  // loader.
  listShift: {
    flex: 1,
  },
  listWrap: {
    flex: 1,
    overflow: "hidden",
    position: "relative",
  },
  moreHeading: { flex: 0, marginBottom: 16, paddingHorizontal: 16 },
  peopleHeader: { gap: 12, paddingHorizontal: 16, paddingTop: 16 },
  peopleHeading: {
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "space-between",
    // Web spaces this row off the first card with `mb-3` on the header
    // wrapper. The list below has no top padding of its own, so without this
    // the heading sits flush against the first card.
    marginBottom: 12,
  },
  peopleHeadingText: { fontFamily: "SofiaProMed", fontSize: 14 },
  railHeading: {
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "space-between",
    paddingHorizontal: 16,
  },
  railIconWell: {
    alignItems: "center",
    borderCurve: "continuous",
    borderRadius: 12,
    height: 36,
    justifyContent: "center",
    width: 36,
  },
  railSubtitle: { fontFamily: "SofiaProReg", fontSize: 12, marginTop: 1 },
  railTitleGroup: { flex: 1, minWidth: 0 },
  railTitleRow: {
    alignItems: "center",
    flex: 1,
    flexDirection: "row",
    gap: 10,
    minWidth: 0,
  },

  refreshButton: { paddingHorizontal: 8, paddingVertical: 4 },
  refreshPill: {
    alignItems: "center",
    flexDirection: "row",
    gap: 4,
  },
  refreshText: { color: "#f97316", fontFamily: "SofiaProMed", fontSize: 12 },
  root: { flex: 1 },
  sectionLabel: {
    fontFamily: "SofiaProMed",
    fontSize: 11,
    letterSpacing: 1,
    paddingHorizontal: 16,
    textTransform: "uppercase",
  },
  sectionTitle: { fontFamily: "SofiaProBold", fontSize: 14 },
  seeAll: { fontFamily: "SofiaProMed", fontSize: 12 },
  seeAllRow: { alignItems: "center", flexDirection: "row", gap: 2 },
});

function mixExplorePosts(asm: FeedPost[], remote: FeedPost[]): FeedPost[] {
  const result: FeedPost[] = [];
  const seen = new Set<string>();
  for (let index = 0; index < Math.max(asm.length, remote.length); index += 1) {
    for (const post of [asm[index], remote[index]]) {
      if (post && !seen.has(post.id)) {
        seen.add(post.id);
        result.push(post);
      }
    }
  }
  return result;
}
