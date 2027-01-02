import {
  communityFeedSearchParams,
  communityPostFilterCount,
  readCommunityFeedSelection,
} from "@asm/db/communities";
import type { CommunityPostFilters as PostFilters } from "@asm/db/communities";
import { Image } from "expo-image";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import {
  Flag,
  Plus,
  Settings,
  PanelLeft,
  Clock,
  TrendingUp,
  Users,
} from "lucide-react-native";
import {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Animated, Pressable, StyleSheet, Text, View } from "react-native";
import type { FlatList, LayoutChangeEvent } from "react-native";
import { GestureDetector } from "react-native-gesture-handler";
import Reanimated, {
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { scheduleOnRN } from "react-native-worklets";

import { StatusActionButton } from "@/components/feedback/status-action-button";
import { usePullToRefresh } from "@/components/feedback/use-pull-to-refresh";
import { IconButton3D } from "@/components/surface/icon-button-3d";
import { MotionModal } from "@/components/surface/motion-modal";
import { metaChip } from "@/components/surface/recipes";
import { SidebarReveal } from "@/components/surface/sidebar-reveal";
import { authClient } from "@/features/auth/lib/auth-client";
import { useSessionContext } from "@/features/auth/state/session";
import { CommunitySidebarPlaceholder } from "@/features/communities/components/community-sidebar-placeholder";
import { openPostComposer } from "@/features/composer/state/open-post-composer";
import { EddieScroll } from "@/features/eddies/components/eddie-scroll";
import {
  FeedSkeleton,
  FeedSkeletonCard,
} from "@/features/feed/components/feed-skeleton";
import { FeedTabs } from "@/features/feed/components/feed-tabs";
import { MoreMenu } from "@/features/feed/components/more-menu";
import type {
  MenuAnchor,
  MoreAction,
} from "@/features/feed/components/more-menu";
import { PostCard } from "@/features/feed/components/post-card";
import { ShareSheet } from "@/features/feed/components/share-sheet";
import { usePostOverflow } from "@/features/feed/components/use-post-overflow";
import { flattenFeedRows } from "@/features/feed/lib/feed-rows";
import type { FeedRow } from "@/features/feed/lib/feed-rows";
import { groupPostsIntoThreads } from "@/features/feed/lib/feed-types";
import type { FeedPost } from "@/features/feed/lib/feed-types";
import {
  advanceOwnedHeader,
  nextFeedMotion,
  HEADER_BAR_HEIGHT,
  resetHeaderScroll,
  setHeaderHidden,
} from "@/features/feed/lib/header-visibility";
import type { FeedMotion } from "@/features/feed/lib/header-visibility";
import { viewBatcher } from "@/features/feed/lib/view-batcher";
import { MobileBottomNav } from "@/features/home/components/mobile-bottom-nav";
import {
  headerSlide,
  MobileHeader,
} from "@/features/home/components/mobile-header";
import { useUnreadNotificationCount } from "@/features/notifications/state/use-unread-count";
import { SafetyDialog } from "@/features/settings/components/safety-dialog";
import {
  SettingsHeaderSkeleton,
  SettingsCardSkeleton,
} from "@/features/settings/components/settings-skeleton";
import { SettingsButton } from "@/features/settings/components/settings-ui";
import { formatNumber } from "@/lib/format/format-number";
import { bottomDockPadding } from "@/lib/layout/bottom-dock-layout";
import type { ViewToken } from "@/lib/layout/list-virtualization";
import { LIST_VIRTUALIZATION_PROPS } from "@/lib/layout/list-virtualization";
import { SHOWS_SCROLL_INDICATOR } from "@/lib/layout/scroll-indicator";
import { getApiBaseUrl } from "@/lib/network/api-env";
import { useAppTheme } from "@/theme";

import {
  CommunityApiError,
  fetchCommunityDetail,
  fetchCommunityPosts,
  fetchCommunityPreview,
} from "../lib/communities-api";
import type { CommunityDetail, CommunityPreview } from "../lib/communities-api";
import {
  COMMUNITY_HIDE_AFTER,
  communityHeaderFrame,
  communityHeaderProgress,
  communityToolbarState,
} from "../lib/community-header-identity";
import { createCommunityHeaderPan } from "../lib/community-header-pan";
import {
  communityMediaUrl,
  communityPageCache,
  communityFeedCacheKey,
} from "../lib/community-page-cache";
import { canReviewCommunityRequests } from "../lib/community-requests-api";
import {
  communityRouteSelection,
  communityPostsHref,
  rememberCommunityPostsHref,
} from "../lib/community-section-links";
import { activeCommunityStore } from "../state/active-community";
import { useCommunityMembership } from "../state/use-community-membership";
import { CommunityAboutCard } from "./community-about-card";
import { CommunityAvatar } from "./community-avatar";
import {
  CommunityDetailHeader,
  CommunityToolbar,
} from "./community-detail-header";
import { CommunityFeedSkeleton } from "./community-feed-skeleton";
import { CommunityJoinButton } from "./community-join-button";
import { CommunityJoinRequests } from "./community-join-requests";
import { CommunityMatureGate } from "./community-mature-gate";
import { CommunityNavigationDrawer } from "./community-navigation-drawer";
import { CommunityNotifyButton } from "./community-notify-button";
import {
  CommunityPostFilters,
  CommunityPostFilterSummary,
} from "./community-post-filters";
import { CommunityPrivateLanding } from "./community-private-landing";
import { CommunityRosterCard } from "./community-roster-card";
import { CommunityRules, CommunitySettings } from "./community-settings";

const COMMUNITY_VIEWABILITY = {
  itemVisiblePercentThreshold: 50,
  minimumViewTime: 200,
};

const SORT_TABS = [
  { label: "New", value: "new" },
  { label: "Top", value: "top" },
] as const;
export function CommunityDetailScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [reporting, setReporting] = useState(false);
  const [navigationOpen, setNavigationOpen] = useState(false);
  const [dockHeight, setDockHeight] = useState(56);
  const params = useLocalSearchParams();
  const slug =
    (Array.isArray(params.slug) ? params.slug[0] : params.slug) ?? "";
  const settingsOpen =
    (Array.isArray(params.settings) ? params.settings[0] : params.settings) ===
    "1";
  function closeSettings() {
    router.setParams({ settings: undefined });
  }
  // The join-request notification and push link here with `?requests=1`.
  const requestsLink =
    (Array.isArray(params.requests) ? params.requests[0] : params.requests) ===
    "1";
  const { theme, isDark } = useAppTheme();
  const { user } = useSessionContext();
  const [detailState, setDetailState] = useState<{
    detail: CommunityDetail;
    scope: string;
  } | null>(null);
  const viewerScope = user?.id ?? "guest";
  const detailScope = `${viewerScope}:${slug}`;
  const detail = detailState?.scope === detailScope ? detailState.detail : null;
  const detailRef = useRef<{ detail: CommunityDetail; scope: string } | null>(
    null
  );
  useEffect(() => {
    detailRef.current = detailState;
  }, [detailState]);
  const [detailError, setDetailError] = useState(false);
  const [detailRefreshError, setDetailRefreshError] = useState(false);
  // A PRIVATE community the viewer cannot read: the detail route answers 404,
  // and the public preview drives the members-only landing instead. Stamped
  // with the viewer and slug so a navigation never shows another community's
  // landing.
  const [privatePreview, setPrivatePreview] = useState<{
    preview: CommunityPreview;
    scope: string;
  } | null>(null);
  const [filters, setFilters] = useState<PostFilters>(() =>
    communityRouteSelection(params)
  );
  const [sort, setSort] = useState(() => communityRouteSelection(params).sort);
  // Filter/sort keystrokes update the picker UI immediately, but the feed
  // query (and its cache key) follows the deferred value, so typing does not
  // reload the whole feed on every keystroke (audit P2-3).
  const deferredFilters = useDeferredValue(filters);
  const deferredSort = useDeferredValue(sort);
  const [revision, setRevision] = useState(0);
  const [posts, setPosts] = useState<FeedPost[]>([]);
  const [visiblePostIds, setVisiblePostIds] = useState<ReadonlySet<string>>(
    new Set()
  );
  const visibleKeyRef = useRef("");
  const handleViewable = useCallback(
    ({ viewableItems }: { viewableItems: ViewToken<FeedRow>[] }) => {
      const ids = viewableItems
        .filter((item) => item.isViewable)
        .map((item) => item.item.post.id);
      // Viewability ticks fire on every scroll settle; only publish when the
      // visible set actually changes so autoplay state does not churn (P1-2).
      // oxlint-disable-next-line unicorn/no-array-sort -- Device Hermes predates ES2023 toSorted (TypeError on device); sort runs on a fresh spread copy.
      const key = [...ids].slice().sort().join(",");
      if (key !== visibleKeyRef.current) {
        visibleKeyRef.current = key;
        setVisiblePostIds(new Set(ids));
      }
    },
    []
  );
  const rows = useMemo(
    () => flattenFeedRows(groupPostsIntoThreads(posts)),
    [posts]
  );
  const unreadNotifications = useUnreadNotificationCount(
    user?.id ?? null,
    Boolean(user)
  );
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [feedError, setFeedError] = useState(false);
  const [moreError, setMoreError] = useState(false);
  const [acceptedSlug, setAcceptedSlug] = useState<string | null>(null);
  const matureAccepted = acceptedSlug === slug;
  const [menuPost, setMenuPost] = useState<FeedPost | null>(null);
  const [menuAnchor, setMenuAnchor] = useState<MenuAnchor | null>(null);
  const [sharePost, setSharePost] = useState<FeedPost | null>(null);
  const generation = useRef(0);
  const paging = useRef(false);
  const forcedKey = useRef<string | null>(null);
  const apiBase = getApiBaseUrl();
  useFocusEffect(
    useCallback(() => {
      if (
        !detail ||
        !user?.id ||
        (detail.community.mature && !matureAccepted)
      ) {
        return;
      }
      viewBatcher.markVisible(visiblePostIds, user.id, {
        apiBase,
        getCookie: () => authClient.getCookie(),
      });
    }, [apiBase, detail, matureAccepted, user, visiblePostIds])
  );
  const cacheKey = communityFeedCacheKey(apiBase, user?.id, slug, {
    ...deferredFilters,
    sort: deferredSort,
  });
  useEffect(() => {
    if (!user?.id || !slug) {
      return;
    }
    const record = async () => {
      try {
        await fetch(
          `${apiBase}/api/communities/${encodeURIComponent(slug)}/visit`,
          { headers: { cookie: await authClient.getCookie() }, method: "POST" }
        );
      } catch {
        // Visits are best effort; a failure must not hide the community.
      }
    };
    void record();
  }, [apiBase, slug, user?.id]);
  const membership = useCommunityMembership({
    initialMembership: detail?.membership ?? null,
    isLoggedIn: Boolean(user),
    slug,
  });
  const handleRetry = useCallback(() => {
    forcedKey.current = cacheKey;
    setRevision((value) => value + 1);
  }, [cacheKey]);
  // oxlint-disable-next-line react/set-state-in-effect -- reset the external detail read for this route before its transport settles
  useEffect(() => {
    const requestRevision = revision;
    if (requestRevision < 0) {
      return;
    }
    let active = true;
    const scope = detailScope;
    const load = async () => {
      const hadDetail = detailRef.current?.scope === scope;
      setDetailState((current) => (current?.scope === scope ? current : null));
      setDetailError(false);
      setDetailRefreshError(false);
      try {
        const options = { apiBase, cookie: await authClient.getCookie() };
        const next = await fetchCommunityDetail(slug, options);
        if (active) {
          setDetailState({ detail: next, scope });
          setPrivatePreview(null);
        }
      } catch (error) {
        // A 404 is also what a PRIVATE community answers a non-member, so ask
        // the preview route before calling the community missing.
        const preview =
          error instanceof CommunityApiError && error.status === 404
            ? await fetchCommunityPreview(slug, {
                apiBase,
                cookie: await authClient.getCookie(),
              }).catch(() => null)
            : null;
        if (!active) {
          return;
        }
        if (preview && !preview.permissions.canReadContent) {
          setDetailState(null);
          setPrivatePreview({ preview, scope });
        } else if (hadDetail) {
          setDetailRefreshError(true);
        } else {
          setDetailError(true);
        }
      }
    };
    const timer = setTimeout(() => {
      if (slug) {
        void load();
      } else {
        setDetailError(true);
      }
    }, 0);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [apiBase, detailScope, slug, revision]);
  // oxlint-disable-next-line react/set-state-in-effect -- hydrate the selected external page cache before its request settles
  useEffect(() => {
    if (revision < 0) {
      return;
    }
    generation.current += 1;
    const token = generation.current;
    const load = async () => {
      const cached = communityPageCache.get(cacheKey);
      const forced = forcedKey.current === cacheKey;
      if (forced) {
        forcedKey.current = null;
      }
      if (!forced) {
        setPosts(cached?.posts ?? []);
        setCursor(cached?.nextCursor ?? null);
        setRefreshing(false);
      }
      setLoading(!cached && !forced);
      setFeedError(false);
      setMoreError(false);
      setLoadingMore(false);
      paging.current = false;
      try {
        const page = await communityPageCache.load(
          cacheKey,
          async () =>
            fetchCommunityPosts(
              slug,
              null,
              { apiBase, cookie: await authClient.getCookie() },
              deferredSort,
              deferredFilters
            ),
          forced
        );
        if (generation.current === token) {
          setPosts(page.posts);
          setCursor(page.nextCursor);
        }
      } catch {
        if (generation.current === token) {
          setFeedError(true);
        }
      }
      if (generation.current === token) {
        setLoading(false);
        setRefreshing(false);
      }
    };
    void load();
    return () => {
      if (generation.current === token) {
        generation.current += 1;
      }
    };
  }, [apiBase, cacheKey, deferredFilters, deferredSort, revision, slug]);
  useFocusEffect(
    useCallback(() => {
      if (detail) {
        activeCommunityStore.getState().set({
          canPost:
            Boolean(user) &&
            membership.membership?.status === "ACTIVE" &&
            (!detail.community.mature || matureAccepted),
          id: detail.community.id,
          slug,
        });
      }
      return () => activeCommunityStore.getState().clear(slug);
    }, [detail, matureAccepted, membership.membership?.status, slug, user])
  );
  // Remember this posts view (with its feed filters) as the community's
  // return destination, mirroring web's rememberSection on every posts view.
  // The Chat-side Posts button restores the filtered href via
  // communityPostsHref instead of the bare community root.
  useEffect(() => {
    if (!slug) {
      return;
    }
    const query = communityFeedSearchParams({
      ...deferredFilters,
      sort: deferredSort,
    }).toString();
    rememberCommunityPostsHref(
      user?.id,
      slug,
      `/a/${slug}${query ? `?${query}` : ""}`
    );
  }, [deferredFilters, deferredSort, slug, user?.id]);
  const handleRefresh = () => {
    setRefreshing(true);
    handleRetry();
  };
  const scrollOffset = useSharedValue(0);
  const visibility = useSharedValue({ baseline: 0, hidden: false });
  const active = useSharedValue(false);
  const focused = useRef(false);
  const publishVisibility = useCallback((hidden: boolean) => {
    if (focused.current) {
      setHeaderHidden(hidden);
    }
  }, []);
  useFocusEffect(
    useCallback(() => {
      const baseline = Math.max(0, scrollOffset.get());
      const hidden = baseline > 0 && visibility.get().hidden;
      visibility.set({ baseline, hidden });
      if (hidden) {
        setHeaderHidden(true);
      } else {
        resetHeaderScroll(baseline);
      }
      focused.current = true;
      active.set(true);
      return () => {
        focused.current = false;
        active.set(false);
      };
    }, [active, scrollOffset, visibility])
  );
  const followUp = headerSlide.interpolate({
    inputRange: [0, 1],
    outputRange: [0, -HEADER_BAR_HEIGHT],
  });
  const listRef = useRef<FlatList<FeedRow>>(null);
  const scrollHeader = useCallback((offset: number) => {
    listRef.current?.scrollToOffset({ animated: false, offset });
  }, []);
  // Chat shortcuts can change the post type while this list is underneath.
  // A plain return to Posts should leave the mounted list and scroll offset alone.
  const savedFeed = useRef<string | null>(null);
  useFocusEffect(
    useCallback(() => {
      const destination = communityPostsHref(user?.id, slug);
      if (savedFeed.current && savedFeed.current !== destination) {
        const [, query] = destination.split("?");
        const { type } = communityRouteSelection(
          Object.fromEntries(new URLSearchParams(query))
        );
        setFilters((current) => ({ ...current, type }));
        scrollHeader(0);
      }
      return () => {
        savedFeed.current = communityPostsHref(user?.id, slug);
      };
    }, [scrollHeader, slug, user?.id])
  );
  const pull = usePullToRefresh({
    offsetTop: HEADER_BAR_HEIGHT,
    failed: feedError || detailError || detailRefreshError,
    onRefresh: handleRefresh,
    refreshing,
    scrollOffset,
    updatedMessage: "Community updated",
  });
  const headerPan = useMemo(
    () =>
      // oxlint-disable-next-line react/refs -- The factory retains touch callbacks and never invokes them during render.
      createCommunityHeaderPan({
        getOffset: () => scrollOffset.get(),
        refreshGesture: pull.gesture,
        scrollTo: scrollHeader,
      }),
    [pull.gesture, scrollHeader, scrollOffset]
  );
  const reportPullOffset = pull.onScrollOffset;
  const endPull = pull.onScrollEndDrag;
  const headerContentHeight = useSharedValue(0);
  const morphProgress = useDerivedValue(() =>
    communityHeaderProgress(scrollOffset.get(), headerContentHeight.get())
  );
  const headerFrame = useDerivedValue(() =>
    communityHeaderFrame(headerContentHeight.get(), morphProgress.get(), 0)
  );
  const headerLayerStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: headerFrame.get().layerY }],
  }));
  const headerSpacerStyle = useAnimatedStyle(() => ({
    height: headerFrame.get().spacerHeight,
  }));
  const toolbar = useDerivedValue(() =>
    communityToolbarState(morphProgress.get())
  );
  const sortStyle = useAnimatedStyle(() => ({
    opacity: toolbar.get().sort,
    pointerEvents:
      toolbar.get().sort > 0 ? ("auto" as const) : ("none" as const),
  }));
  const compactStyle = useAnimatedStyle(() => ({
    opacity: toolbar.get().identity,
    pointerEvents: toolbar.get().identity
      ? ("auto" as const)
      : ("none" as const),
  }));
  const handleHeaderTabsLayout = useCallback(
    (event: LayoutChangeEvent) => {
      headerContentHeight.set(event.nativeEvent.layout.y);
    },
    [headerContentHeight]
  );
  const motion = useSharedValue<FeedMotion>("idle");
  const revealed = useSharedValue(false);
  const handleScroll = useAnimatedScrollHandler({
    onBeginDrag: (event) => {
      motion.set("drag");
      revealed.set(false);
      visibility.set({
        ...visibility.get(),
        baseline: Math.max(0, event.contentOffset.y),
      });
    },
    onEndDrag: () => {
      motion.set(nextFeedMotion(motion.get(), "endDrag"));
      scheduleOnRN(endPull);
    },
    onMomentumBegin: () =>
      motion.set(nextFeedMotion(motion.get(), "beginMomentum")),
    onMomentumEnd: () =>
      motion.set(nextFeedMotion(motion.get(), "endMomentum")),
    onScroll: (event) => {
      const offset = event.contentOffset.y;
      const previous = scrollOffset.get();
      scrollOffset.set(offset);
      if (active.get()) {
        const state = visibility.get();
        const next = { ...state };
        revealed.set(
          advanceOwnedHeader(
            next,
            offset,
            COMMUNITY_HIDE_AFTER,
            motion.get(),
            revealed.get()
          )
        );
        visibility.set(next);
        if (state.hidden !== next.hidden) {
          scheduleOnRN(publishVisibility, next.hidden);
        }
      }
      if (offset <= 0 || previous <= 0) {
        scheduleOnRN(reportPullOffset, offset);
      }
    },
  });
  const handleMore = useCallback(
    async (retry = false) => {
      if (
        !cursor ||
        paging.current ||
        loading ||
        feedError ||
        (moreError && !retry)
      ) {
        return;
      }
      const token = generation.current;
      paging.current = true;
      setLoadingMore(true);
      setMoreError(false);
      try {
        const page = await fetchCommunityPosts(
          slug,
          cursor,
          { apiBase, cookie: await authClient.getCookie() },
          deferredSort,
          deferredFilters
        );
        if (generation.current === token) {
          const next = communityPageCache.append(cacheKey, page);
          setPosts(next.posts);
          setCursor(next.nextCursor);
        }
      } catch {
        if (generation.current === token) {
          setMoreError(true);
        }
      }
      if (generation.current === token) {
        paging.current = false;
        setLoadingMore(false);
      }
    },
    [
      apiBase,
      cacheKey,
      cursor,
      deferredFilters,
      deferredSort,
      feedError,
      loading,
      moreError,
      slug,
    ]
  );
  const handleEndReached = useCallback(() => {
    void handleMore();
  }, [handleMore]);
  const handleRetryMore = useCallback(() => {
    void handleMore(true);
  }, [handleMore]);
  const overflow = usePostOverflow({
    onDeleted: (id) => {
      communityPageCache.removePost(id);
      setPosts((current) => current.filter((post) => post.id !== id));
    },
    onHide: (post) => {
      communityPageCache.removePost(post.id);
      setPosts((current) => current.filter((entry) => entry.id !== post.id));
    },
    onModerated: handleRetry,
    onTagsSaved: handleRetry,
    viewerId: user?.id ?? null,
  });
  const handleAction = (action: MoreAction) => {
    if (menuPost) {
      overflow.onAction(action, menuPost);
    }
    setMenuPost(null);
    setMenuAnchor(null);
  };
  const handleRequireLogin = () => router.push("/(auth)/login");
  const headerUser = user
    ? {
        avatarUrl: user.image ?? null,
        id: user.id,
        username: user.username ?? "",
      }
    : null;
  // Memoized feed rows (audit P1-1): the inline renderItem, empty and footer
  // used to be recreated every render, re-rendering every mounted card on
  // each keystroke or viewability tick. Defined before the early returns so
  // hook order stays stable across loading/error/ready states.
  const renderPost = useCallback(
    ({ item }: { item: FeedRow }) => (
      <EddieScroll value={listRef}>
        <PostCard
          active={
            visiblePostIds.has(item.post.id) &&
            (!detail?.community.mature || matureAccepted)
          }
          hasThreadChild={item.hasThreadChild}
          hasThreadParent={item.hasThreadParent}
          showCommunity={false}
          post={item.post}
          viewerId={user?.id}
          onMore={(post, anchor) => {
            setMenuPost(post);
            setMenuAnchor(anchor);
          }}
          onShare={setSharePost}
        />
      </EddieScroll>
    ),
    [detail?.community.mature, matureAccepted, user?.id, visiblePostIds]
  );
  const listEmpty = useMemo(() => {
    if (loading || filters !== deferredFilters || sort !== deferredSort) {
      return <FeedSkeleton />;
    }
    if (feedError) {
      return (
        <View style={styles.state}>
          <Text style={{ color: theme.inputText }}>Couldn't load posts</Text>
          <StatusActionButton label="Try again" onPress={handleRetry} />
        </View>
      );
    }
    return (
      <View style={styles.state}>
        <Text
          style={{
            color: theme.inputText,
            fontFamily: "SofiaProBold",
            fontSize: 18,
          }}
        >
          {communityPostFilterCount(filters)
            ? "No posts match these filters"
            : "No posts yet"}
        </Text>
        <Text style={{ color: theme.dividerText, fontFamily: "SofiaProReg" }}>
          {communityPostFilterCount(filters)
            ? "Try a different combination or clear your filters."
            : "Be the first to post here."}
        </Text>
      </View>
    );
  }, [
    deferredFilters,
    deferredSort,
    feedError,
    filters,
    handleRetry,
    loading,
    sort,
    theme.dividerText,
    theme.inputText,
  ]);
  const listFooter = useMemo(() => {
    if (loadingMore) {
      return <FeedSkeletonCard />;
    }
    if (moreError && posts.length > 0 && cursor) {
      return (
        <View style={styles.state}>
          <Text
            accessibilityRole="alert"
            style={{ color: theme.dividerText, fontFamily: "SofiaProReg" }}
          >
            Couldn't load more posts.
          </Text>
          <StatusActionButton label="Try again" onPress={handleRetryMore} />
        </View>
      );
    }
  }, [
    cursor,
    handleRetryMore,
    loadingMore,
    moreError,
    posts.length,
    theme.dividerText,
  ]);
  const handleBack = () => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace("/communities");
    }
  };
  const header = (
    <MobileHeader
      user={headerUser}
      hideOnScroll={Boolean(detail) && !detailError}
      onBack={handleBack}
      backLabel="Go back"
      unreadCount={unreadNotifications}
    />
  );
  if (detailError) {
    return (
      <View style={[styles.root, { backgroundColor: theme.containerBg }]}>
        {header}
        <View style={[styles.root, styles.state]}>
          <Text
            style={{
              color: theme.inputText,
              fontFamily: "SofiaProBold",
              fontSize: 18,
            }}
          >
            Couldn't load this community
          </Text>
          <StatusActionButton label="Try again" onPress={handleRetry} />
        </View>
      </View>
    );
  }
  const landingScope = `${user?.id ?? "guest"}:${slug}`;
  if (!detail && privatePreview?.scope === landingScope) {
    return (
      <View style={[styles.root, { backgroundColor: theme.containerBg }]}>
        {header}
        <View style={styles.listWrap}>
          <CommunityPrivateLanding
            key={landingScope}
            bottomPadding={bottomDockPadding({
              bottomInset: insets.bottom,
              dockHeight,
            })}
            initialPreview={privatePreview.preview}
            isLoggedIn={Boolean(user)}
            onAccessGranted={handleRetry}
            onRequireLogin={handleRequireLogin}
          />
        </View>
        <MobileBottomNav onHeightChange={setDockHeight} />
      </View>
    );
  }
  if (!detail) {
    return (
      <View style={[styles.root, { backgroundColor: theme.containerBg }]}>
        {header}
        {settingsOpen ? (
          <View
            accessibilityLabel="Loading community settings"
            accessibilityState={{ busy: true }}
            className="gap-4 p-4"
          >
            <SettingsHeaderSkeleton />
            <SettingsCardSkeleton />
            <SettingsCardSkeleton fields={1} />
          </View>
        ) : (
          <CommunityFeedSkeleton />
        )}
      </View>
    );
  }
  const { community } = detail;
  const staff =
    membership.membership?.status === "ACTIVE" &&
    (membership.membership.role === "OWNER" ||
      membership.membership.role === "MODERATOR");
  const chip = metaChip(isDark);
  const banner = communityMediaUrl(community.bannerUrl, apiBase);
  const navigationButton = (
    <IconButton3D
      accessibilityLabel="Open community sidebar"
      icon={PanelLeft}
      inset
      size={36}
      onPress={() => setNavigationOpen(true)}
    />
  );
  const page = (
    <View style={[styles.root, { backgroundColor: theme.containerBg }]}>
      {header}
      <GestureDetector gesture={pull.gesture}>
        <View style={[styles.listWrap, { marginTop: -HEADER_BAR_HEIGHT }]}>
          <Animated.View
            pointerEvents="box-none"
            style={[
              StyleSheet.absoluteFill,
              {
                zIndex: 3,
                top: HEADER_BAR_HEIGHT,
                transform: [{ translateY: followUp }],
              },
            ]}
          >
            <GestureDetector gesture={headerPan}>
              <Reanimated.View
                style={[
                  styles.headerLayer,
                  { backgroundColor: theme.containerBg },
                  headerLayerStyle,
                ]}
              >
                <CommunityDetailHeader
                  accentColor={community.accentColor}
                  avatar={<CommunityAvatar community={community} size={76} />}
                  banner={
                    banner ? (
                      <Image
                        source={{ uri: banner }}
                        contentFit="cover"
                        style={StyleSheet.absoluteFill}
                      />
                    ) : null
                  }
                  name={community.name}
                  handle={`a/${community.slug}`}
                  actions={
                    user ? (
                      <>
                        <CommunityJoinButton
                          expanded
                          style={{ flex: 1, minWidth: 106 }}
                          isLoggedIn={Boolean(user)}
                          membershipState={membership}
                          onRequireLogin={handleRequireLogin}
                        />
                        {membership.membership?.status === "ACTIVE" &&
                        (!community.mature || matureAccepted) ? (
                          <View className="min-w-[142px] flex-[1.45]">
                            <SettingsButton
                              block
                              label="Create post"
                              leadingIcon={Plus}
                              onPress={openPostComposer}
                            />
                          </View>
                        ) : null}
                      </>
                    ) : null
                  }
                >
                  {community.type === "PRIVATE" ? (
                    <Reanimated.View
                      style={[
                        styles.privateChip,
                        {
                          backgroundColor: chip.background,
                          borderColor: chip.border,
                          boxShadow: chip.shadows,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.privateChipText,
                          { color: theme.inputText },
                        ]}
                      >
                        {community.inviteOnly ? "Invite only" : "Private"}
                      </Text>
                    </Reanimated.View>
                  ) : null}
                  <View className="flex-row items-center gap-1">
                    <Users color={theme.dividerText} size={13} />
                    <Text
                      style={[styles.metaText, { color: theme.dividerText }]}
                    >
                      {formatNumber(detail.stats.members)}{" "}
                      {detail.stats.members === 1 ? "member" : "members"}
                    </Text>
                  </View>
                </CommunityDetailHeader>
                <Reanimated.View
                  className="absolute top-3 left-3"
                  style={sortStyle}
                >
                  {navigationButton}
                </Reanimated.View>
                {user ? (
                  <Reanimated.View
                    className="absolute top-3 right-3 flex-row items-center gap-2"
                    style={sortStyle}
                  >
                    {staff && (
                      <IconButton3D
                        accessibilityLabel="Community settings"
                        icon={Settings}
                        size={36}
                        iconSize={18}
                        onPress={() => router.setParams({ settings: "1" })}
                      />
                    )}
                    {canReviewCommunityRequests(
                      community.type,
                      membership.membership
                    ) ? (
                      <CommunityJoinRequests
                        compact
                        key={`${user?.id ?? "guest"}:${slug}`}
                        initiallyOpen={requestsLink}
                        onDecided={handleRetry}
                        slug={slug}
                      />
                    ) : null}
                    {membership.membership?.role === "OWNER" ? null : (
                      <>
                        <IconButton3D
                          accessibilityLabel="Report community"
                          icon={Flag}
                          size={36}
                          onPress={() => setReporting(true)}
                        />
                        {reporting ? (
                          <SafetyDialog
                            close={() => setReporting(false)}
                            target={{
                              kind: "community",
                              membership:
                                membership.membership?.status === "ACTIVE"
                                  ? {
                                      slug: community.slug,
                                      onLeave: () => router.back(),
                                    }
                                  : undefined,
                              id: community.id,
                              label: community.name,
                            }}
                          />
                        ) : null}
                      </>
                    )}
                    <CommunityNotifyButton
                      isLoggedIn={Boolean(user)}
                      membershipState={membership}
                      onRequireLogin={handleRequireLogin}
                    />
                  </Reanimated.View>
                ) : null}
                <CommunityToolbar onLayout={handleHeaderTabsLayout}>
                  <Reanimated.View style={[styles.sortBar, sortStyle]}>
                    <View className="min-w-0 flex-1">
                      <FeedTabs
                        variant="community"
                        renderLabel={({ value, label }, selected) => {
                          const Icon = value === "new" ? Clock : TrendingUp;
                          return (
                            <View className="flex-row items-center gap-[6px]">
                              <Icon
                                size={16}
                                color={selected ? "#f66b15" : theme.dividerText}
                              />
                              <Text
                                className={
                                  selected
                                    ? "font-sofiaProSoftBold text-[14px] leading-[20px]"
                                    : "font-sofiaProSoftMed text-[14px] leading-[20px]"
                                }
                                style={{
                                  color: selected
                                    ? theme.inputText
                                    : theme.dividerText,
                                }}
                              >
                                {label}
                              </Text>
                            </View>
                          );
                        }}
                        active={sort}
                        fill
                        bordered={false}
                        tabs={SORT_TABS}
                        onChange={setSort}
                      />
                    </View>
                  </Reanimated.View>
                  <Reanimated.View
                    style={[styles.compactIdentity, compactStyle]}
                  >
                    {navigationButton}
                    <CommunityAvatar community={community} size={28} />
                    <Text
                      numberOfLines={1}
                      className="font-sofiaProSoftBold shrink text-sm"
                      style={{ color: theme.inputText }}
                    >
                      {community.name}
                    </Text>
                    <Text
                      numberOfLines={1}
                      className="font-sofiaProSoft shrink text-xs"
                      style={{ color: theme.dividerText }}
                    >
                      a/{community.slug}
                    </Text>
                  </Reanimated.View>
                </CommunityToolbar>
              </Reanimated.View>
            </GestureDetector>
          </Animated.View>
          <GestureDetector gesture={pull.nativeScrollGesture}>
            <Reanimated.FlatList
              keyboardShouldPersistTaps="handled"
              ref={listRef}
              {...LIST_VIRTUALIZATION_PROPS}
              style={{ flex: 1 }}
              contentContainerStyle={{
                flexGrow: posts.length ? 0 : 1,
                paddingTop: HEADER_BAR_HEIGHT,
                paddingBottom:
                  HEADER_BAR_HEIGHT +
                  bottomDockPadding({
                    bottomInset: insets.bottom,
                    dockHeight,
                  }),
              }}
              data={rows}
              keyExtractor={(row) => row.post.id}
              ListHeaderComponent={
                <>
                  <Reanimated.View style={headerSpacerStyle} />
                  <CommunityPostFilterSummary
                    filters={filters}
                    onClear={() =>
                      setFilters(
                        readCommunityFeedSelection(new URLSearchParams())
                      )
                    }
                  />
                  {feedError && posts.length > 0 ? (
                    <Pressable
                      accessibilityRole="button"
                      onPress={handleRefresh}
                    >
                      <Text
                        accessibilityRole="alert"
                        style={{ color: theme.dividerText, padding: 12 }}
                      >
                        Couldn't refresh posts. Tap to retry.
                      </Text>
                    </Pressable>
                  ) : null}
                </>
              }
              ListEmptyComponent={listEmpty ?? undefined}
              ListFooterComponent={listFooter}
              onScroll={handleScroll}
              scrollEventThrottle={16}
              onEndReached={handleEndReached}
              onEndReachedThreshold={0.6}
              viewabilityConfig={COMMUNITY_VIEWABILITY}
              onViewableItemsChanged={handleViewable}
              renderItem={renderPost}
              showsVerticalScrollIndicator={SHOWS_SCROLL_INDICATOR}
            />
          </GestureDetector>
          {pull.loader}
        </View>
      </GestureDetector>
      <MobileBottomNav onHeightChange={setDockHeight} />
      <MoreMenu
        anchor={menuAnchor}
        entries={
          menuPost
            ? overflow.entriesFor(menuPost, {
                showCaptions: false,
                showingAlt: false,
              })
            : []
        }
        onAction={handleAction}
        onClose={() => {
          setMenuPost(null);
          setMenuAnchor(null);
        }}
      />
      <ShareSheet post={sharePost} onClose={() => setSharePost(null)} />
      {overflow.dialogs}
      {community.mature && !matureAccepted ? (
        <CommunityMatureGate
          community={community}
          onEnter={() => setAcceptedSlug(slug)}
          onLeave={() => router.back()}
        />
      ) : null}
      {staff &&
        user &&
        settingsOpen &&
        (!community.mature || matureAccepted) && (
          <MotionModal
            visible
            animationType="slide"
            onRequestClose={closeSettings}
          >
            <CommunitySettings
              community={community}
              viewerId={user.id}
              owner={membership.membership?.role === "OWNER"}
              close={closeSettings}
              refresh={handleRetry}
              onProfile={(username) => {
                closeSettings();
                router.push({
                  pathname: "/users/[username]",
                  params: { username },
                });
              }}
            />
          </MotionModal>
        )}
    </View>
  );
  const sidebar = detail ? (
    <CommunityNavigationDrawer
      key={`${user?.id ?? "guest"}:${slug}`}
      about={<CommunityAboutCard detail={detail} />}
      rules={
        community.rules?.length ? (
          <CommunityRules rules={community.rules} />
        ) : null
      }
      filterCount={communityPostFilterCount(filters)}
      filters={
        <CommunityPostFilters
          filters={filters}
          onChange={(next) => {
            scrollHeader(0);
            setFilters(next);
            setNavigationOpen(false);
          }}
        />
      }
      people={
        community.type === "PRIVATE" &&
        membership.membership?.status !== "ACTIVE" ? undefined : (
          <CommunityRosterCard
            key={String(membership.canModerate)}
            onProfile={(username) => {
              setNavigationOpen(false);
              router.push({
                pathname: "/users/[username]",
                params: { username },
              });
            }}
            canModerate={membership.canModerate}
            viewerId={user?.id}
            slug={slug}
          />
        )
      }
      avatarUrl={detail.community.avatarUrl}
      feedType={filters.type}
      onFeedType={(type) => {
        if (type !== filters.type) {
          scrollHeader(0);
          setFilters((current) => ({ ...current, type }));
        }
      }}
      active="posts"
      accentColor={detail.community.accentColor}
      communityName={detail.community.name}
      onClose={() => setNavigationOpen(false)}
      slug={slug}
      viewerId={user?.id}
    />
  ) : null;
  return (
    <SidebarReveal
      placeholder={
        <CommunitySidebarPlaceholder
          side="left"
          onClose={() => setNavigationOpen(false)}
        />
      }
      side="left"
      open={navigationOpen && Boolean(detail)}
      onOpenChange={setNavigationOpen}
      sidebar={sidebar}
    >
      {page}
    </SidebarReveal>
  );
}
const styles = StyleSheet.create({
  headerLayer: { left: 0, position: "absolute", right: 0, top: 0, zIndex: 3 },
  listWrap: { flex: 1, overflow: "hidden", position: "relative" },
  metaText: { flexShrink: 1, fontFamily: "SofiaProReg", fontSize: 13 },
  sortBar: {
    position: "absolute",
    left: 0,
    right: 0,
    flexDirection: "row",
    gap: 8,
    alignItems: "center",
    zIndex: 1,
  },
  compactIdentity: {
    paddingHorizontal: 12,
    alignItems: "center",
    flex: 1,
    flexDirection: "row",
    gap: 8,
    minWidth: 0,
    minHeight: 44,
  },
  // Web's `chip-3d px-1.5 text-[10px]`.
  privateChip: {
    borderRadius: 99,
    borderWidth: 1,
    paddingHorizontal: 6,
    paddingVertical: 1,
  },
  privateChipText: { fontFamily: "SofiaProMed", fontSize: 10 },
  root: { flex: 1 },
  state: {
    alignItems: "center",
    gap: 12,
    justifyContent: "center",
    padding: 32,
  },
});
