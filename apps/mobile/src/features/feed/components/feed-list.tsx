import {
  includesNativeSource,
  groupFeedUpdates,
  toggleUpdateGroup,
  activeNetworkInterests,
  feedRenderPolicy,
  discoveryMode,
  feedAvailability,
  filterExternalRecommendations,
  externalNetworkPostAllowed,
  externalNetworkPostRecommended,
  sendFeedMixReport,
} from "@asm/protocols/discovery";
import type { WorldEntry } from "@asm/ui/lib/world-stories";
import { worldLeadSlot } from "@asm/ui/lib/world-stories";
// One tab's feed list: thread-grouped post cards in a FlashList with
// pull-refresh, infinite scroll, per-tab scroll memory (restores position
// when switching tabs, like web's useFeedScrollMemory), the new-content
// pill overlay, and loading/error/empty/end states mirroring web HomeFeed.
import { FlashList } from "@shopify/flash-list";
import type { FlashListRef, ViewToken } from "@shopify/flash-list";
import { Image } from "expo-image";
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type {
  ComponentRef,
  ReactElement,
  ReactNode,
  Ref,
  RefObject,
} from "react";
import type { ScrollViewInstance, ScrollViewProps } from "react-native";
import {
  Animated,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import { GestureDetector } from "react-native-gesture-handler";
import Reanimated, {
  useAnimatedReaction,
  useAnimatedStyle,
  ReduceMotion,
  createAnimatedComponent,
  scrollTo,
  useAnimatedRef,
  useAnimatedScrollHandler,
  useDerivedValue,
  useReducedMotion,
  withTiming,
  useSharedValue,
} from "react-native-reanimated";
import type { SharedValue } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

import noFeedImage from "@/assets/images/nofeed.png";
import notFoundImage from "@/assets/images/notfound.png";
import { AuthPromptCard } from "@/components/auth/auth-prompt-card";
import { usePullToRefresh } from "@/components/feedback/use-pull-to-refresh";
import { Gradient3D } from "@/components/surface/gradient-3d";
import {
  ORANGE_BUTTON_SHADOWS,
  ORANGE_GRADIENT,
  ORANGE_PRESSED_GRADIENT,
} from "@/components/surface/recipes";
import { authClient } from "@/features/auth/lib/auth-client";
import { useSessionContext } from "@/features/auth/state/session";
import { EddieScroll } from "@/features/eddies/components/eddie-scroll";
import { FeedErrorState } from "@/features/feed/components/feed-error-state";
import { useFeedExposures } from "@/features/network/state/feed-exposures";
import { useNetworkSettings } from "@/features/network/state/use-network-settings";
import { HomeStory, useWorldHome } from "@/features/world/home-story";
import { haptic } from "@/lib/interaction/haptics";
import { SHOWS_SCROLL_INDICATOR } from "@/lib/layout/scroll-indicator";
import {
  deliveryDuration,
  mobileMark,
  traceMobile,
} from "@/lib/lifecycle/mobile-performance";
import { useStartupPresented } from "@/lib/lifecycle/startup-context";
import { getApiBaseUrl } from "@/lib/network/api-env";
import { withAuthHeaders } from "@/lib/network/auth-headers";
import { useConnectivity } from "@/lib/network/connectivity";
import { useAppTheme } from "@/theme";

import { getExternalPostView } from "../lib/external-post-view";
import type { FeedVariant } from "../lib/feed-api";
import {
  feedPrefetchStart,
  feedPrefetchUrls,
  createFeedPrefetchQueue,
} from "../lib/feed-prefetch";
import type { FeedPrefetchItem } from "../lib/feed-prefetch";
import {
  feedDrawDistance,
  feedRowType,
  lastMountedRow,
  outrunningFeed,
} from "../lib/feed-render-window";
import { feedReturnDuration, feedReturnEasing } from "../lib/feed-return";
import { incomingFeedRows } from "../lib/feed-rows";
import { orderByIndex } from "../lib/feed-types";
import type { FeedPost } from "../lib/feed-types";
import {
  HEADER_BAR_HEIGHT,
  advanceHomeHeader,
  homeHeaderPosition,
  nextFeedMotion,
  SHOW_SLIP,
  setHeaderHidden,
  resetHeaderScroll,
} from "../lib/header-visibility";
import type { FeedMotion } from "../lib/header-visibility";
import { externalArrivalKeys, homeArrivals } from "../lib/home-arrivals";
import {
  clearHomePosition,
  homePositionTarget,
  rememberHomePosition,
  positionForHome,
  settleHomePosition,
} from "../lib/home-position";
import {
  rememberHomePreview,
  useHomePreview,
  previewForScope,
} from "../lib/home-preview";
import {
  homePullAction,
  externalLeadDate,
  revealDistance,
  remainingPillCount,
  pullLanding,
  pullListOffset,
  canPlaceFeedHead,
  openingDelay,
  postsAbove,
  homePreviewWindow,
  previewCapacity,
} from "../lib/home-pull";
import { hasVideoAttachment } from "../lib/media-kind";
import { feedImagePixelWidth } from "../lib/media-url";
import {
  needsTimelineCommit,
  latestWindow,
  mixedFeedRows,
  freshestOpening,
  resumeReadingWindow,
  visibleLeadTime,
  orderedTimelineRows,
  nativePostForRow,
  stableTimelineRows,
} from "../lib/mixed-feed-rows";
import type { TimelineRow } from "../lib/mixed-feed-rows";
import { rememberViewed, viewedTimeline } from "../lib/offline-timeline";
import { pillAuthors } from "../lib/pill-authors";
import { viewBatcher } from "../lib/view-batcher";
import {
  isSameVisibilityPublish,
  visibleRowsChanged,
  setAutoplayPostId,
  setVisiblePostIds,
  setFeedMediaActive,
} from "../lib/visible-posts";
import {
  useAltVisible,
  useAltVisibilityStore,
} from "../state/alt-visibility-store";
import {
  useFeedSourceStore,
  useExternalExclusions,
} from "../state/feed-source-store";
import {
  consumeFeedTop,
  feedCache,
  subscribeFeedTopRequests,
} from "../state/feed-store";
import { useBlueskyFeed } from "../state/use-bluesky-feed";
import { useFeedTab } from "../state/use-feed";
import { useFeedImpressions } from "../state/use-feed-impressions";
import { useVideoCaptionsStore } from "../state/video-captions-store";
import { BlueskyPostCard } from "./bluesky-post-card";
import { FeedDivider } from "./feed-divider";
import { FeedSkeleton } from "./feed-skeleton";
import {
  FeedViewport,
  nativeRenderer,
  partialPull,
  stripHandoff,
} from "./feed-viewport";
import { buildMoreEntries, MoreMenu } from "./more-menu";
import type { MenuAnchor, MoreAction } from "./more-menu";
import { NewContentPill } from "./new-content-pill";
import type { NewContentPillProps, PillAuthor } from "./new-content-pill";
import { PostCard } from "./post-card";
import { FeedMediaScope } from "./post-media";
import { ShareSheet } from "./share-sheet";
import { usePostOverflow } from "./use-post-overflow";

// All lists reconcile through the same handler, whose lifetime is the batcher,
// so unmounting a neighbouring tab cannot remove another tab's reconciliation.
viewBatcher.onFlush = (counts) => {
  feedCache.updatePostsEverywhere(
    new Map(
      Object.entries(counts).map(([postId, viewCount]) => [
        postId,
        { viewCount },
      ])
    )
  );
};

// Scroll offsets survive tab switches (and unmounts) like web's
// useFeedScrollMemory with memoryKey `home:${tab}`.
const scrollMemory = new Map<string, number>();
const EMPTY_TIMELINE: TimelineRow[] = [];
// Stable across renders so the list never re-subscribes viewability on every
// tick. minimumViewTime avoids flapping during fast flings.
const STABLE_VIEWABILITY = {
  minimumViewTime: 300,
  viewAreaCoveragePercentThreshold: 50,
};
type HomeRow = TimelineRow | { kind: "world"; id: string; value: WorldEntry };
// Cross the thread boundary once per card, without rendering the list.
// Ignore a late reaction after the committed queue has changed neighbours.
function PullPill({
  neighbours,
  heights,
  distance,
  source,
  count,
  ...props
}: NewContentPillProps & {
  neighbours: TimelineRow[];
  heights: SharedValue<number[]>;
  distance: SharedValue<number>;
  source?: "native" | "external";
}) {
  const adjacent = neighbours.at(-1)?.id;
  const [preview, setPreview] = useState({ adjacent, count: 0 });
  useAnimatedReaction(
    () => revealDistance(heights.get(), distance.get(), partialPull).count,
    (next, previous) => {
      if (next !== (previous ?? 0)) {
        scheduleOnRN(setPreview, { adjacent, count: next });
      }
    }
  );
  const exposed = preview.adjacent === adjacent ? preview.count : 0;
  return (
    <NewContentPill
      {...props}
      count={remainingPillCount(count, neighbours, exposed, source)}
    />
  );
}

function MountedRow({
  id,
  mounted,
  children,
}: {
  id: string;
  mounted: RefObject<Set<string>>;
  children: ReactNode;
}) {
  useLayoutEffect(() => {
    const ids = mounted.current;
    ids.add(id);
    return () => {
      ids.delete(id);
    };
  }, [id, mounted]);
  return children;
}

function requestMomentumEvents() {
  // Android only emits native momentum events with an explicit callback.
  // The scroll worklet consumes the events on the UI thread.
}

function reportDragEnd(offset: number, end: number) {
  mobileMark("home.drag.end", {
    offset: Math.round(offset),
    end: Math.round(end),
  });
}

function reportCoastStart(offset: number, end: number) {
  mobileMark("home.coast.start", {
    offset: Math.round(offset),
    end: Math.round(end),
  });
}

function reportCoastStop(offset: number, end: number) {
  mobileMark("home.coast.stop", {
    offset: Math.round(offset),
    end: Math.round(end),
  });
}

function feedRowKey(row: HomeRow): string {
  return row.id;
}

// Start paging as the forward render window approaches the tail.
const FEED_PREFETCH_SCREENS = 3.5;

// At offset zero an Android anchor can undo a requested prepend, even if
// disabled in the same commit. Enable row anchoring only below the head.
const feedAnchor = { disabled: false };
const freeScroll = { disabled: true };
const RETURN_IDLE = -1;
const RETURN_PENDING = -2;
// FlashList also keeps unused cells in the native content view. Bound their
// display lists on Android without reducing the forward or reverse window.
const recyclePoolLimit = Platform.OS === "android" ? 8 : 24;

const AnimatedFeedList = createAnimatedComponent(FlashList<HomeRow>);

// Guest prompt copy (web client-home AuthPromptCard) and empty-feed copy
// (web home-feed / following). Following's empty state is one line on web.
const GUEST_FOLLOWING_DESCRIPTION =
  "Follow people you love and their fleets will land right here.";

const EMPTY_COPY: Record<FeedVariant, { description: string; title: string }> =
  {
    following: {
      description: "",
      title:
        "No Fleets found. Start following people to see their Fleets here!",
    },
    latest: {
      description: "The latest Fleets will appear here.",
      title: "No Fleets yet.",
    },
    personalized: {
      description:
        "Your feed will learn from what you read, amplify, bookmark, and discuss.",
      title: "No personalized Fleets to show here.",
    },
    trending: {
      description: "Posts with the most aura will surface here.",
      title: "No trending fleets yet.",
    },
  };

// Web's manual "Load more posts" premium button, offered after a source fails.
function LoadMoreButton({
  label = "Load more posts",
  onPress,
}: {
  label?: string;
  onPress: () => void;
}) {
  return (
    <View style={styles.loadMore}>
      <Pressable
        accessibilityLabel={label}
        accessibilityRole="button"
        onPress={() => {
          haptic();
          onPress();
        }}
      >
        {({ pressed }) => (
          <Gradient3D
            colors={pressed ? ORANGE_PRESSED_GRADIENT : ORANGE_GRADIENT}
            radius={9999}
            shadows={ORANGE_BUTTON_SHADOWS}
            style={[styles.loadMorePill, pressed && styles.loadMorePressed]}
          >
            <Text style={styles.loadMoreText}>{label}</Text>
          </Gradient3D>
        )}
      </Pressable>
    </View>
  );
}

// The non-list states (loading skeleton, error, empty) fill the space the
// list would. The child keeps the flex it needs to fill the remaining space.
function FeedState({ children }: { children: ReactNode }) {
  return (
    <View collapsable={false} style={styles.stateWrap}>
      {children}
    </View>
  );
}

// One recycled row. Memoized on stable props; the alt flag is read inside
// through the store selector, so toggling alt re-renders only that card —
// the list's renderRow keeps a stable identity and memoized PostCards below
// it skip every scroll tick. Lives at module scope so its identity (and the
// recycled native views behind it) survives the list's own renders.
const FeedRowItem = memo(
  ({
    cardBorder,
    item,
    onMore,
    onShare,
    showCommunityReason,
    viewerId,
  }: {
    cardBorder: string;
    item: TimelineRow;
    onMore: (post: FeedPost, anchor: MenuAnchor) => void;
    onShare: (post: FeedPost) => void;
    showCommunityReason: boolean;
    viewerId: string | undefined;
  }) => {
    const postId = item.kind === "asm" ? item.value.post.id : item.id;
    const showAlt = useAltVisible(postId);
    const row = item.kind === "asm" ? item.value : null;
    return (
      <>
        {item.kind === "asm" ? (
          <PostCard
            active
            hasThreadChild={item.value.hasThreadChild}
            hasThreadParent={item.value.hasThreadParent}
            onMore={onMore}
            onShare={onShare}
            post={item.value.post}
            showAlt={showAlt}
            showCommunityReason={showCommunityReason}
            viewerId={viewerId}
          />
        ) : (
          <BlueskyPostCard onShare={onShare} post={item.value} />
        )}
        <FeedDivider color={cardBorder} continuesThread={row?.hasThreadChild} />
      </>
    );
  }
);
FeedRowItem.displayName = "FeedRowItem";

interface FeedListProps {
  // Whether this tab is the visible one. Data fetching uses `enabled`
  // (neighbours preload in the background); video autoplay, viewability
  // publishing and header signals use `active` (visible only). Defaults to
  // `enabled` so single-list surfaces keep working unchanged.
  active?: boolean;
  // Extra tail padding when an overlay (guest banner + floating dock) sits
  // over the feed's end, so the last post scrolls clear of it. End padding
  // never moves visible items, so it can jump with overlay visibility.
  bottomInset?: number;
  enabled: boolean;
  // Every page reserves the same space for the persistent editor above the pager.
  editorActive?: boolean;
  headerHeight?: number;
  noticeOffset: Animated.AnimatedInterpolation<number>;
  headerScrollOffset?: SharedValue<number>;
  userId: string | undefined;
  variant: FeedVariant;
}

export const FeedList = memo(
  ({
    active,
    bottomInset = 0,
    enabled,
    editorActive = false,
    headerHeight = 0,
    noticeOffset,
    headerScrollOffset,
    userId,
    variant,
  }: FeedListProps) => {
    const isActive = active ?? enabled;
    const presented = useStartupPresented();
    const { theme } = useAppTheme();
    const viewport = useWindowDimensions();
    const pixelWidth = feedImagePixelWidth(viewport);
    const { user, isPending: sessionPending } = useSessionContext();
    const network = useNetworkSettings({ homePreview: true });
    const selectedSource = useFeedSourceStore((state) => state.source);
    const source = selectedSource;
    const excluded = useExternalExclusions(userId ?? "guest");
    const includeBluesky = source !== "asm";

    const external = useBlueskyFeed(
      discoveryMode(variant),
      isActive &&
        enabled &&
        includeBluesky &&
        (variant !== "following" || Boolean(userId)),
      userId,
      variant === "following",
      {
        surface: "home",
        mixed: source === "all",
        mastodonOnly: source === "mastodon",
      }
    );
    const rowScope = `${variant}:${userId ?? "guest"}:${network.previewScope ?? network.scope}:${source}:${network.locale}`;
    const { offline, restores } = useConnectivity();
    const viewer = userId ?? "guest";
    const [historyReady, setHistoryReady] = useState(false);
    useEffect(() => {
      let cancelled = false;
      void homeArrivals
        .hydrate()
        .then(() => !cancelled && setHistoryReady(true));
      return () => {
        cancelled = true;
      };
    }, []);
    const arrivalViewer =
      isActive && enabled && userId === user?.id ? viewer : null;
    const seenViewer = useRef<string | null>(null);
    useLayoutEffect(() => {
      seenViewer.current = arrivalViewer;
      return () => {
        seenViewer.current = null;
      };
    }, [arrivalViewer]);
    const [saved, setSaved] = useState<{
      scope: string;
      posts: typeof external.posts;
    }>();
    const writableScope =
      network.ready &&
      !offline &&
      isActive &&
      enabled &&
      includeBluesky &&
      source !== "mastodon" &&
      userId === user?.id
        ? rowScope
        : null;
    const historyScope = useRef<string | null>(null);
    useEffect(() => {
      historyScope.current = writableScope;
      return () => {
        historyScope.current = null;
      };
    }, [writableScope]);
    useEffect(() => {
      if (
        !offline ||
        !network.ready ||
        !isActive ||
        !includeBluesky ||
        userId !== user?.id
      ) {
        return;
      }
      let cancelled = false;
      void viewedTimeline(rowScope).then(
        (items) => !cancelled && setSaved({ scope: rowScope, posts: items })
      );
      return () => {
        cancelled = true;
      };
    }, [
      offline,
      network.ready,
      isActive,
      includeBluesky,
      rowScope,
      userId,
      user?.id,
    ]);
    const memoryKey = JSON.stringify([
      "home",
      variant,
      userId,
      source,
      network.previewScope ?? network.scope,
      network.locale,
    ]);
    const resume = useMemo(
      () =>
        userId && !scrollMemory.has(memoryKey)
          ? positionForHome(rowScope)
          : undefined,
      [memoryKey, rowScope, userId]
    );
    const reading = useMemo(() => {
      if (
        !userId ||
        userId !== user?.id ||
        variant === "following" ||
        !includeBluesky ||
        source === "mastodon" ||
        scrollMemory.has(memoryKey)
      ) {
        return;
      }
      const { head } = useHomePreview.getState();
      const savedPosts = head?.scope === rowScope ? head.reading : undefined;
      if (
        savedPosts?.length &&
        (!resume?.preview.length ||
          savedPosts.some((post) => `bluesky:${post.id}` === resume.id))
      ) {
        return savedPosts;
      }
      return resume?.preview.length ? resume.preview : undefined;
    }, [
      userId,
      user?.id,
      variant,
      includeBluesky,
      source,
      memoryKey,
      rowScope,
      resume,
    ]);
    const { showPreview } = external;
    useLayoutEffect(() => {
      if (
        reading &&
        network.ready &&
        isActive &&
        enabled &&
        !scrollMemory.has(memoryKey)
      ) {
        showPreview(reading, () => false);
      }
    }, [reading, network.ready, isActive, enabled, memoryKey, showPreview]);
    const preview = useHomePreview((state) =>
      previewForScope(state.head, rowScope)
    );
    const visibleExternal = useMemo(() => {
      if (reading && external.status === "loading" && !external.posts.length) {
        return reading;
      }
      if (
        preview &&
        !external.posts.length &&
        (offline || external.status === "error" || external.sourceStatus) &&
        !(offline && saved?.scope === rowScope && saved.posts.length)
      ) {
        return preview;
      }
      if (
        saved?.scope !== rowScope ||
        (!offline && external.status === "success")
      ) {
        return external.posts;
      }
      const ids = new Set(external.posts.map((item) => item.id));
      return [
        ...external.posts,
        ...saved.posts.filter((item) => !ids.has(item.id)),
      ];
    }, [
      external.posts,
      external.status,
      external.sourceStatus,
      offline,
      rowScope,
      saved,
      reading,
      preview,
    ]);
    const externalPosts = useMemo(
      () =>
        filterExternalRecommendations(
          visibleExternal.filter(
            (post) =>
              (network.ready || network.previewing) &&
              (variant === "following"
                ? externalNetworkPostAllowed(
                    post,
                    network.settings.preferences,
                    network.settings.topicScope
                  )
                : externalNetworkPostRecommended(
                    post,
                    network.settings.preferences,
                    undefined,
                    network.settings.topicScope
                  ))
          ),
          excluded
        ),
      [
        visibleExternal,
        excluded,
        network.previewing,
        network.ready,
        network.settings.preferences,
        network.settings.topicScope,
        variant,
      ]
    );
    const saveWindow = useCallback(
      (anchor?: string) => {
        if (
          !writableScope ||
          external.status !== "success" ||
          external.sourceStatus ||
          visibleExternal !== external.posts
        ) {
          return;
        }
        void rememberHomePreview(
          writableScope,
          externalPosts,
          userId && variant !== "following" ? (anchor ?? null) : undefined
        );
      },
      [
        writableScope,
        userId,
        variant,
        external.status,
        external.sourceStatus,
        visibleExternal,
        external.posts,
        externalPosts,
      ]
    );
    useEffect(() => {
      const position = positionForHome(rowScope);
      const anchor = position?.id.startsWith("bluesky:")
        ? position.id
        : position?.following.find((key) => key.startsWith("bluesky:"));
      saveWindow(anchor?.slice("bluesky:".length));
    }, [rowScope, saveWindow]);
    const blurTarget = useRef<ComponentRef<typeof View>>(null);
    const listRef = useRef<FlashListRef<HomeRow>>(null);
    const previousSource = useRef(source);
    useEffect(() => {
      if (previousSource.current !== source) {
        previousSource.current = source;
        listRef.current?.scrollToOffset({ animated: false, offset: 0 });
      }
    }, [source]);
    const scrollOffset = useSharedValue(scrollMemory.get(memoryKey) ?? 0);
    const [atHead, setAtHead] = useState(
      () => (scrollMemory.get(memoryKey) ?? 0) < 16
    );
    const anchorInvalidated = useRef(false);
    const publishAtHead = useCallback((next: boolean) => {
      if (!next && anchorInvalidated.current) {
        // While anchoring was off, a prepend moved the old tracked row.
        // Rebase once without applying its height a second time. FlashList
        // restores normal recycling at the end of this layout commit.
        listRef.current?.prepareForLayoutAnimationRender();
        anchorInvalidated.current = false;
        mobileMark("home.anchor.rebase");
      }
      setAtHead(next);
    }, []);
    const chronologicalHead =
      variant === "latest" && source === "all" && atHead;
    const pinnedHeaderOffset = useSharedValue(0);
    const scrollActive = useSharedValue(false);
    const motion = useSharedValue<FeedMotion>("idle");
    const userDragged = useSharedValue(false);
    const revealedByPan = useSharedValue(false);
    const scrollVisibility = useSharedValue({ baseline: 0, hidden: false });

    // Latest viewable ids are retained so the tab can publish them when it
    // becomes active; the FlatList retains the first closure, so activity is
    // read through a ref.
    const enabledRef = useRef(isActive);
    const latestVisibleRef = useRef<ReadonlySet<string>>(new Set());
    const visibleRows = useRef<{ index: number; id: string }[]>([]);
    const latestNativeRef = useRef<ReadonlySet<string>>(new Set());
    const markNativeViews = useCallback(() => {
      if (!userId) {
        return;
      }
      viewBatcher.markVisible(latestNativeRef.current, userId, {
        apiBase: getApiBaseUrl(),
        getCookie: () => authClient.getCookie(),
      });
    }, [userId]);
    // The autoplay owner the last viewability pass nominated, retained for the
    // same reason as the ids: switching back to this tab restores playback
    // without waiting for a scroll event that may never come.
    const latestAutoplayRef = useRef<string | null>(null);
    const mediaReady = useRef(false);
    const [sharePost, setSharePost] = useState<FeedPost | null>(null);
    const [moreTarget, setMoreTarget] = useState<{
      anchor: MenuAnchor;
      post: FeedPost;
    } | null>(null);
    // The overflow menu's own alt label follows the same flag the row reads,
    // so the menu never disagrees with the card behind it.
    const moreAltShown = useAltVisibilityStore((state) =>
      moreTarget ? state.ids.has(moreTarget.post.id) : false
    );
    const showCaptions = useVideoCaptionsStore((state) => state.showCaptions);
    const toggleCaptions = useVideoCaptionsStore(
      (state) => state.toggleCaptions
    );
    // Layout can publish zero before the live sources arrive. Only real intent
    // or a meaningful restoration ends the provisional opening.
    const [engagedScope, setEngagedScope] = useState<string | null>(null);
    const [settledScope, setSettledScope] = useState<string | null>(null);
    const reader = useRef({ scope: rowScope, engaged: false });
    const engageReader = useCallback(() => {
      if (reader.current.scope !== rowScope || reader.current.engaged) {
        return;
      }
      reader.current.engaged = true;
      mobileMark("home.engaged", { variant });
      if (settledScope !== rowScope || resume) {
        setEngagedScope(rowScope);
      }
    }, [rowScope, variant, settledScope, resume]);
    if (
      editorActive &&
      engagedScope !== rowScope &&
      settledScope !== rowScope
    ) {
      setEngagedScope(rowScope);
    }
    useLayoutEffect(() => {
      if (reader.current.scope !== rowScope) {
        reader.current = { scope: rowScope, engaged: false };
        userDragged.set(false);
      }
      if (editorActive) {
        reader.current.engaged = true;
      }
    }, [editorActive, rowScope, userDragged]);
    const canOpenAtTop = useCallback(
      () =>
        !resume &&
        !reading &&
        enabledRef.current &&
        reader.current.scope === rowScope &&
        !reader.current.engaged &&
        !useConnectivity.getState().offline &&
        !userDragged.get() &&
        (scrollMemory.get(memoryKey) ?? 0) < 16 &&
        scrollOffset.get() < 16,
      [memoryKey, rowScope, scrollOffset, userDragged, resume, reading]
    );
    const {
      cacheKey,
      incomingIds,
      dismissPost,
      fetchNext,
      hasMore,
      sparseTail,
      newItems,
      opening: nativeOpening,
      posts,
      respectInterests,
      refresh,
      revalidate,
      showNewPosts,
      status,
      undoDismiss,
    } = useFeedTab({
      canOpenAtTop,
      active: isActive && includesNativeSource(source),
      enabled: enabled && includesNativeSource(source),
      source,
      userId,
      variant,
    });

    const lastRestore = useRef(restores);
    const revalidateExternal = external.revalidate;
    useEffect(() => {
      if (
        offline ||
        !network.ready ||
        !isActive ||
        !enabled ||
        lastRestore.current === restores
      ) {
        return;
      }
      lastRestore.current = restores;
      if (includesNativeSource(source)) {
        revalidate();
      }
      if (includeBluesky) {
        void revalidateExternal(true);
      }
    }, [
      restores,
      offline,
      network.ready,
      isActive,
      enabled,
      source,
      includeBluesky,
      revalidate,
      revalidateExternal,
    ]);
    const impressionPosts = useMemo(
      () => [...posts, ...externalPosts.map(getExternalPostView)],
      [posts, externalPosts]
    );
    useFeedImpressions(impressionPosts, latestVisibleRef, isActive, user?.id);

    const overflow = usePostOverflow({
      onDeleted: (postId) => {
        // A deleted post leaves the feed the same way a hidden one does, but
        // with no undo: there is nothing left to bring back.
        dismissPost(postId);
      },
      onHide: (post) => {
        dismissPost(post.id);
      },
      onModerated: (postId, next) => {
        feedCache.updatePostEverywhere(postId, next);
      },
      onTagsSaved: (postId, tags) => {
        feedCache.updatePostEverywhere(postId, {
          tags: tags.map((name) => ({ id: name, name })),
        });
      },
      onToggleAlt: (post) => {
        useAltVisibilityStore.getState().toggle(post.id);
      },
      onToggleCaptions: () => {
        toggleCaptions();
      },
      onUndoHide: (post) => {
        undoDismiss(post.id);
      },
      viewerId: user?.id ?? null,
    });

    const handleMoreAction = useCallback(
      (action: MoreAction) => {
        const morePost = moreTarget?.post;
        if (!morePost) {
          return;
        }
        overflow.onAction(action, morePost);
      },
      [moreTarget, overflow]
    );
    // Stable row callbacks so memoized PostCards do not re-render on every list
    // tick. Inline closures here used to defeat the memo on every scroll frame.
    const handleOpenMore = useCallback(
      (target: FeedPost, anchor: MenuAnchor) => {
        setMoreTarget({ anchor, post: target });
      },
      []
    );
    const handleShare = useCallback((post: FeedPost) => {
      setSharePost(post);
    }, []);
    const handleCloseShare = useCallback(() => {
      setSharePost(null);
    }, []);
    const handleCloseMore = useCallback(() => {
      setMoreTarget(null);
    }, []);

    // A tab the reader was just sent to (their own post landing at the head of
    // Latest) must land at the top, not at the offset they left it at. The
    // request is one-shot and claimed here, so the memory restore below is
    // skipped for that visit instead of the two fighting over the offset.
    const jumpedToTop = useRef(false);
    const restoredScroll = useRef(false);
    useEffect(() => {
      if (!isActive || !consumeFeedTop(variant)) {
        return;
      }
      jumpedToTop.current = true;
      // oxlint-disable-next-line react/set-state-in-effect -- a one-shot navigation request resets head placement
      setAtHead(true);
      scrollMemory.delete(memoryKey);
      void clearHomePosition(rowScope);
      feedCache.rememberAnchor(cacheKey, undefined);
      scrollOffset.set(0);
      pinnedHeaderOffset.set(0);
      headerScrollOffset?.set(0);
      listRef.current?.scrollToOffset({ animated: false, offset: 0 });
    }, [
      cacheKey,
      rowScope,
      isActive,
      memoryKey,
      variant,
      scrollOffset,
      pinnedHeaderOffset,
      headerScrollOffset,
    ]);

    // Reserve the remaining editor height in the notice plane, even at rest.
    const noticeStyle = useAnimatedStyle(() => ({
      transform: [
        {
          translateY: Math.max(
            0,
            headerHeight -
              HEADER_BAR_HEIGHT -
              Math.max(0, scrollOffset.get() - pinnedHeaderOffset.get())
          ),
        },
      ],
    }));
    const returnRef = useAnimatedRef<typeof FlashList<HomeRow>>();
    const returnOffset = useSharedValue(RETURN_IDLE);
    const [returning, setReturning] = useState(false);
    const placement = useRef(0);
    const accepting = useRef(false);
    useLayoutEffect(() => {
      if (accepting.current) {
        accepting.current = false;
        mobileMark("home.accept.commit");
      }
    });
    const reduceMotion = useReducedMotion();
    useDerivedValue(() => {
      const y = returnOffset.get();
      if (y >= 0) {
        scrollTo(returnRef, 0, y, false);
      }
    });
    const finishReturn = useCallback(() => {
      placement.current += 1;
      returnOffset.set(RETURN_IDLE);
      setReturning(false);
      mobileMark("home.return.end");
    }, [returnOffset]);
    const returnToTop = useCallback(
      (immediate = false, preservePull = false) => {
        const list = listRef.current;
        if (!list || !enabledRef.current) {
          return;
        }
        placement.current += 1;
        const ticket = placement.current;
        scrollMemory.delete(memoryKey);
        void clearHomePosition(rowScope);
        feedCache.rememberAnchor(cacheKey, undefined);
        const start = Math.max(0, scrollOffset.get());
        scrollVisibility.set({ baseline: start, hidden: false });
        setHeaderHidden(false);
        motion.set("idle");
        revealedByPan.set(true);
        if (immediate && partialPull) {
          anchorInvalidated.current = true;
        }
        if (preservePull) {
          // The measured handoff owns the only scroll command. A return
          // scheduled here would overwrite the partial offset next frame.
          setAtHead(true);
          return;
        }
        if (immediate && start === 0 && atHead) {
          // A prepend at rest has no return animation. Keep the recycler's
          // overscan and the next gesture intact through the handoff.
          return;
        }
        setReturning(true);
        const duration =
          reduceMotion || immediate
            ? 0
            : feedReturnDuration(start, list.getWindowSize().height);
        mobileMark("home.return.begin", {
          distance: Math.round(start),
          duration,
        });
        if (start < 1 || (immediate && start <= list.getWindowSize().height)) {
          if (immediate) {
            if (start > 0) {
              list.scrollToOffset({ offset: 0, animated: false });
            }
            setAtHead(true);
            returnOffset.set(RETURN_PENDING);
            requestAnimationFrame(() => {
              if (
                returnOffset.get() === RETURN_PENDING &&
                placement.current === ticket
              ) {
                // Never correct a reader's next drag. onBeginDrag clears
                // RETURN_PENDING before a new input can take ownership.
                if (enabledRef.current && scrollOffset.get() > 0) {
                  list.scrollToOffset({ offset: 0, animated: false });
                }
                finishReturn();
              }
            });
          } else {
            list.scrollToOffset({ offset: 0, animated: false });
            finishReturn();
          }
          return;
        }
        if (!duration || !list.getNativeScrollRef()) {
          returnOffset.set(RETURN_PENDING);
          const completePlacement = () => {
            if (
              enabledRef.current &&
              placement.current === ticket &&
              returnOffset.get() === RETURN_PENDING
            ) {
              finishReturn();
            }
          };
          void list
            .scrollToIndex({
              animated: false,
              index: 0,
              viewOffset: -list.getFirstItemOffset(),
            })
            .then(completePlacement)
            .catch(completePlacement);
          return;
        }
        returnRef(list);
        returnOffset.set(start);
        returnOffset.set(
          withTiming(
            0,
            {
              duration,
              easing: feedReturnEasing,
            },
            (finished) => {
              if (finished) {
                scheduleOnRN(finishReturn);
              }
            }
          )
        );
      },
      [
        atHead,
        cacheKey,
        rowScope,
        memoryKey,
        reduceMotion,
        finishReturn,
        motion,
        revealedByPan,
        returnOffset,
        returnRef,
        scrollOffset,
        scrollVisibility,
      ]
    );

    // Requests that arrive while this feed is already on screen: the variant's
    // own (a publish landing in Latest) or the dock's "home" reselect, which
    // web's reselectFeedNavigation answers by taking the visible feed to the top.
    useEffect(() => {
      if (!isActive) {
        return;
      }
      return subscribeFeedTopRequests(() => {
        if (!consumeFeedTop(variant) && !consumeFeedTop("home")) {
          return;
        }
        returnToTop();
      });
    }, [isActive, returnToTop, variant]);

    // A freshly shown tab starts with the header visible; its own scroll
    // takes over hiding from there. Becoming active always publishes the
    // retained viewable ids (even when empty) so stale ids from the previous
    // tab cannot keep an off-screen video playing.
    useEffect(() => {
      enabledRef.current = isActive;
      if (!isActive) {
        setFeedMediaActive(memoryKey, false);
      }
      if (isActive) {
        const offset = Math.max(
          0,
          scrollOffset.get() - pinnedHeaderOffset.get()
        );
        headerScrollOffset?.set(offset);
        scrollVisibility.set({ baseline: offset, hidden: false });
        scrollActive.set(true);
        resetHeaderScroll(offset);
        const stored = latestVisibleRef.current;
        // A pre-mounted tab may have reported its viewport while inactive.
        // The list need not send a second visibility event on activation.
        markNativeViews();
        setVisiblePostIds(stored);
        // Keep the poster during the route transition. Recheck the actual
        // visible owner after settling instead of waking a covered player.
        const play = setTimeout(() => {
          mediaReady.current = true;
          setFeedMediaActive(memoryKey, true);
          setAutoplayPostId(latestAutoplayRef.current);
        }, 250);
        return () => {
          clearTimeout(play);
          mediaReady.current = false;
          finishReturn();
          enabledRef.current = false;
          setFeedMediaActive(memoryKey, false);
          scrollActive.set(false);
          scrollMemory.set(memoryKey, Math.max(0, scrollOffset.get()));
          setVisiblePostIds(new Set());
          setAutoplayPostId(null);
        };
      }
    }, [
      isActive,
      markNativeViews,
      memoryKey,
      finishReturn,
      scrollActive,
      scrollOffset,
      scrollVisibility,
      pinnedHeaderOffset,
      headerScrollOffset,
    ]);

    const publishVisibleIds = useCallback(
      (ids: ReadonlySet<string>, autoplayPostId: string | null) => {
        // Ticks repeat the same viewport on every scroll nudge; republishing
        // would re-spread ids, re-mark views and re-notify every tile per
        // tick. The retained refs still update so tab switches restore them.
        if (
          isSameVisibilityPublish(
            latestVisibleRef.current,
            latestAutoplayRef.current,
            ids,
            autoplayPostId
          )
        ) {
          return;
        }
        latestVisibleRef.current = ids;
        latestAutoplayRef.current = autoplayPostId;
        if (!enabledRef.current) {
          return;
        }
        // Enqueue synchronously; read fresh credentials once when the batch
        // flushes, rather than storing an expiring cookie for this list's lifetime.
        if (ids.size > 0) {
          useFeedExposures.getState().remember(userId ?? "guest", [...ids]);
          markNativeViews();
        }
        setVisiblePostIds(new Set(ids));
        // Exactly one tile autoplays, the topmost visible video of this tab.
        if (mediaReady.current) {
          setAutoplayPostId(autoplayPostId);
        }
      },
      [markNativeViews, userId]
    );

    const prefetchStart = useRef(0);
    const schedulePrefetch = useRef<(() => void) | null>(null);
    const prefetch = useMemo(
      () =>
        createFeedPrefetchQueue((url) =>
          Image.prefetch(url, { cachePolicy: "memory-disk" })
        ),
      []
    );
    useEffect(() => () => prefetch([]), [prefetch]);
    // Prefetch at the leading edge of a fling. Keep the dwell time for autoplay
    // and analytics so passing through a card still does not count as a view.
    const prefetchVisibility = useMemo(
      () => [
        {
          viewabilityConfig: {
            minimumViewTime: 0,
            itemVisiblePercentThreshold: 1,
          },
          onViewableItemsChanged: ({
            viewableItems,
          }: {
            viewableItems: ViewToken<HomeRow>[];
          }) => {
            if (!enabledRef.current) {
              return;
            }
            let lastIndex = -1;
            for (const item of viewableItems) {
              lastIndex = Math.max(lastIndex, item.index ?? -1);
            }
            const start = feedPrefetchStart(lastIndex);
            if (lastIndex >= 0 && prefetchStart.current !== start) {
              prefetchStart.current = start;
              schedulePrefetch.current?.();
            }
          },
        },
      ],
      []
    );
    // FlashList tokens carry the same index/item shape orderByIndex needs.
    const handleViewableItemsChanged = useCallback(
      ({
        viewableItems,
      }: {
        viewableItems: { index?: number | null; item: HomeRow }[];
      }) => {
        const ids = new Set<string>();
        const nativeIds = new Set<string>();
        let autoplayPostId: string | null = null;
        visibleRows.current = viewableItems.flatMap(({ index, item }) =>
          typeof index !== "number" || !item ? [] : [{ index, id: item.id }]
        );
        const ordered = orderByIndex(viewableItems);
        if (seenViewer.current && enabledRef.current) {
          homeArrivals.record(
            seenViewer.current,
            ordered.flatMap(({ item }) =>
              item.kind === "asm" || item.kind === "world"
                ? [item.id]
                : externalArrivalKeys(item.value)
            )
          );
        }
        if (historyScope.current && enabledRef.current) {
          rememberViewed(
            historyScope.current,
            ordered.flatMap(({ item }) =>
              item.kind !== "asm" && item.kind !== "world" ? [item.value] : []
            )
          );
        }
        for (const item of ordered) {
          if (item.item.kind === "world") {
            continue;
          }
          const post =
            item.item.kind === "asm"
              ? nativePostForRow(item.item)
              : getExternalPostView(item.item.value);
          if (post) {
            ids.add(post.id);
            if (item.item.kind === "asm") {
              nativeIds.add(post.id);
            }
            if (!autoplayPostId && hasVideoAttachment(post)) {
              autoplayPostId = post.id;
            }
          }
        }
        latestNativeRef.current = nativeIds;
        publishVisibleIds(ids, autoplayPostId);
      },
      [publishVisibleIds]
    );

    // Above every early return below: a hook called after one is conditional.
    const refreshing = status === "refreshing" || external.refreshing;
    // A reverse drag can stop a running fling without moving the native offset.
    // Keep the dock visible through residual momentum and anchor corrections until the next drag.
    const revealAfterDrag = useCallback(
      (distance: number) => {
        if (distance <= SHOW_SLIP || !enabledRef.current) {
          return;
        }
        revealedByPan.set(true);
        scrollVisibility.set({
          baseline: Math.max(0, scrollOffset.get() - pinnedHeaderOffset.get()),
          hidden: false,
        });
        setHeaderHidden(false);
      },
      [scrollOffset, pinnedHeaderOffset, scrollVisibility, revealedByPan]
    );
    // Keep the probe buffers separate from the list until the reader asks for them.
    // Prepending even with anchoring changes the measured rows during a native fling.
    const acceptExternalHead = external.acceptNew;
    const strip = useSharedValue(0);
    const limitHeight = useSharedValue(0);
    const cardHeights = useSharedValue<number[]>([]);
    const pendingLanding = useRef<{
      id: string;
      offset: number;
      serial: number;
    } | null>(null);
    const origin = useSharedValue(0);
    const carry = useSharedValue(0);
    const distanceToHead = useSharedValue(0);
    const continuationVelocity = useSharedValue(0);
    const dragging = useSharedValue(false);
    const pillOrigin = useSharedValue(-1);
    const edge = useMemo(
      () => ({
        carry: partialPull ? carry : undefined,
        continuation:
          partialPull && Platform.OS === "android" && !reduceMotion
            ? { velocity: continuationVelocity, pinned: pinnedHeaderOffset }
            : undefined,
        distanceToHead:
          partialPull && Platform.OS === "android" ? distanceToHead : undefined,
        limit: limitHeight,
        origin,
        shift: strip,
        dragging,
        moveFromPill: (distance: number) => {
          "worklet";
          // The floating button is outside ScrollView. Continue a partial
          // pull even if the next finger lands directly on the pill.
          const start = pillOrigin.get();
          if (start > 0 && distance > 0) {
            scrollTo(returnRef, 0, Math.max(0, start - distance), false);
          }
        },
        snap: (distance: number, velocity: number) => {
          "worklet";
          return partialPull
            ? pullLanding(
                cardHeights.get(),
                distance,
                reduceMotion ? 0 : velocity
              )
            : revealDistance(cardHeights.get(), distance).height;
        },
      }),
      [
        cardHeights,
        carry,
        continuationVelocity,
        pinnedHeaderOffset,
        distanceToHead,
        reduceMotion,
        limitHeight,
        origin,
        strip,
        dragging,
        pillOrigin,
        returnRef,
      ]
    );
    const [storyOrigin, setStoryOrigin] = useState<{
      scope: string;
      id: string;
    } | null>(null);
    const storyStart =
      storyOrigin?.scope === rowScope ? storyOrigin.id : undefined;
    const pull = usePullToRefresh({
      edge,
      onReverseDrag: revealAfterDrag,
      onPullAbove: () => beginReveal(),
      failed: status === "error" || external.status === "error",
      onRefresh: () => {
        if (
          pullAction === "reveal" &&
          !editorActive &&
          !nativeNewCount &&
          !externalNewCount
        ) {
          revealNewPosts();
          return;
        }
        if (pullAction === "refresh") {
          mobileMark("home.refresh", {
            retry: status === "error" || external.status === "error",
          });
          setStoryOrigin(null);
          void reloadWorld();
          refresh();
          if (includeBluesky) {
            void external.refresh();
          }
        }
      },
      refreshing,
      scrollOffset,
    });
    const savePosition = useCallback(
      (offset: number) => {
        const list = listRef.current;
        if (
          !list ||
          !enabledRef.current ||
          !userDragged.get() ||
          reader.current.scope !== rowScope
        ) {
          return;
        }
        scrollMemory.set(memoryKey, Math.max(0, offset));
        const index = list.getFirstVisibleIndex();
        const { data } = list.props;
        const first = data?.[index];
        const layout = index >= 0 ? list.getLayout(index) : undefined;
        if (offset > 16 && (!first || !layout?.height)) {
          return;
        }
        const nearbyRows = data?.slice(index, index + 6) ?? [];
        if (includesNativeSource(source)) {
          const native = nearbyRows.find((row) => row.kind === "asm");
          feedCache.rememberAnchor(
            cacheKey,
            offset > 16 ? native?.value.post.id : undefined
          );
        }
        if (!userId || userId !== user?.id) {
          return;
        }
        if (offset <= 16) {
          void clearHomePosition(rowScope);
          saveWindow();
          return;
        }
        if (
          !first ||
          !layout ||
          first.kind === "world" ||
          first.kind === "mastodon"
        ) {
          void clearHomePosition(rowScope);
          return;
        }
        const inset = Math.round(offset - list.getFirstItemOffset() - layout.y);
        const nearby =
          first.kind === "bluesky" && variant !== "following"
            ? nearbyRows.flatMap((row) =>
                row.kind === "bluesky" ? [row.value] : []
              )
            : [];
        const following = nearbyRows
          .slice(1)
          .flatMap((row) =>
            row.kind === "asm" || row.kind === "bluesky" ? [row.id] : []
          );
        const order = data
          ?.slice(Math.max(0, index - 256), index + 256)
          .flatMap((row) =>
            row.kind === "asm" || row.kind === "bluesky" ? [row.id] : []
          );
        void rememberHomePosition(
          rowScope,
          first.id,
          inset,
          nearby,
          following,
          order
        );
        saveWindow(
          nearbyRows
            .find((row) => row.kind === "bluesky")
            ?.id.slice("bluesky:".length)
        );
        mobileMark("home.position.saved", { index, inset, source: first.kind });
      },
      [
        cacheKey,
        memoryKey,
        source,
        rowScope,
        saveWindow,
        userDragged,
        userId,
        user?.id,
        variant,
      ]
    );
    // Programmatic settling can emit many idle offsets. Persist only the
    // final measured row, and never replay a delayed save after a jump.
    const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    useEffect(
      () => () => {
        if (saveTimer.current) {
          clearTimeout(saveTimer.current);
        }
      },
      []
    );
    const saveOffset = useCallback(
      (offset: number) => {
        if (saveTimer.current) {
          clearTimeout(saveTimer.current);
        }
        if (offset <= 16) {
          savePosition(offset);
          return;
        }
        const ticket = placement.current;
        saveTimer.current = setTimeout(() => {
          if (
            ticket === placement.current &&
            motion.get() === "idle" &&
            returnOffset.get() === RETURN_IDLE
          ) {
            savePosition(scrollOffset.get());
          }
        }, 125);
      },
      [savePosition, motion, returnOffset, scrollOffset]
    );
    const publishHidden = useCallback(
      (hidden: boolean) => {
        if (enabledRef.current && (!hidden || !revealedByPan.get())) {
          setHeaderHidden(hidden);
        }
      },
      [revealedByPan]
    );
    const { onHeadReached } = pull;
    const reportPullOffset = pull.onScrollOffset;
    const endPull = pull.onScrollEndDrag;
    const updateHeader = (offset: number) => {
      "worklet";
      const pinned = pinnedHeaderOffset.get();
      const { origin: nextPin, travel } = homeHeaderPosition(
        offset,
        pinned,
        headerHeight
      );
      if (nextPin !== pinned) {
        pinnedHeaderOffset.set(nextPin);
      }
      const editor = Math.min(headerHeight, travel);
      if (headerScrollOffset && headerScrollOffset.get() !== editor) {
        headerScrollOffset.set(editor);
      }
      const state = scrollVisibility.get();
      const next = { ...state };
      advanceHomeHeader(
        next,
        travel,
        headerHeight,
        motion.get(),
        revealedByPan.get()
      );
      scrollVisibility.set(next);
      if (next.hidden !== state.hidden) {
        scheduleOnRN(publishHidden, next.hidden);
      }
      return travel;
    };
    const finishMotion = (event: "endDrag" | "endMomentum", offset: number) => {
      "worklet";
      const current = motion.get();
      if (current === "idle" || nextFeedMotion(current, event) !== "idle") {
        return;
      }
      // Android may coalesce the last scroll sample into the end event.
      if (scrollActive.get()) {
        updateHeader(offset);
      }
      motion.set("idle");
      scheduleOnRN(saveOffset, offset);
    };
    const mounted = useRef(new Set<string>());
    const filledEnd = useSharedValue(0);
    // Android can combine several flings into a single momentum interval.
    // Each drag release owns the next coast, even without another begin event.
    const coasting = useSharedValue(false);
    const handleScroll = useAnimatedScrollHandler({
      onBeginDrag: (event) => {
        if (returnOffset.get() !== RETURN_IDLE) {
          returnOffset.set(RETURN_IDLE);
          scheduleOnRN(setReturning, false);
        }
        coasting.set(false);
        userDragged.set(true);
        revealedByPan.set(false);
        motion.set(nextFeedMotion(motion.get(), "beginDrag"));
        scrollVisibility.set({
          ...scrollVisibility.get(),
          baseline: Math.max(
            0,
            event.contentOffset.y - pinnedHeaderOffset.get()
          ),
        });
      },
      onEndDrag: (event) => {
        finishMotion("endDrag", event.contentOffset.y);
        coasting.set(event.contentOffset.y > 0);
        if (traceMobile) {
          scheduleOnRN(reportDragEnd, event.contentOffset.y, filledEnd.get());
        }
        scheduleOnRN(endPull);
      },
      onMomentumBegin: (event) => {
        if (traceMobile) {
          scheduleOnRN(
            reportCoastStart,
            event.contentOffset.y,
            filledEnd.get()
          );
        }
        motion.set(nextFeedMotion(motion.get(), "beginMomentum"));
      },
      onMomentumEnd: (event) => {
        continuationVelocity.set(0);
        coasting.set(false);
        finishMotion("endMomentum", event.contentOffset.y);
      },
      onScroll: (event) => {
        const offset = event.contentOffset.y;
        const previous = scrollOffset.get();
        scrollOffset.set(offset);
        if (scrollActive.get()) {
          if (
            previous > 0 &&
            offset <= 0 &&
            coasting.get() &&
            returnOffset.get() === RETURN_IDLE
          ) {
            onHeadReached();
          }
          if (
            Platform.OS === "android" &&
            coasting.get() &&
            motion.get() !== "drag" &&
            returnOffset.get() === RETURN_IDLE &&
            outrunningFeed(
              offset,
              previous,
              event.layoutMeasurement.height,
              filledEnd.get()
            )
          ) {
            // Android aborts the scroller on a non-animated position command.
            // Preserve this exact offset instead of jumping back to a row.
            coasting.set(false);
            scrollTo(returnRef, 0, offset, false);
            if (traceMobile) {
              scheduleOnRN(reportCoastStop, offset, filledEnd.get());
            }
          }
          const previousTravel = previous - pinnedHeaderOffset.get();
          const travel = updateHeader(offset);
          if (motion.get() === "idle" && returnOffset.get() === RETURN_IDLE) {
            scheduleOnRN(saveOffset, offset);
          }
          // The unexposed part of a newly accepted card is not a fling.
          // Preserve the compact render window through the transfer.
          const nearTop = travel < 16;
          const wasNearTop = previousTravel < 16;
          if (nearTop !== wasNearTop) {
            scheduleOnRN(publishAtHead, nearTop);
          }
          // Ordinary scrolling stays on the UI thread. The custom refresh
          // loader only needs top crossings and iOS bounce distances on JS.
          if (offset <= 0 || previous <= 0) {
            scheduleOnRN(reportPullOffset, offset);
          }
        }
      },
    });
    // FlashList's outer view does not scroll; the pull's native gesture must
    // bind to the actual ScrollView, like the HackerNews tab does.
    const renderScrollComponent = useCallback(
      (props: ScrollViewProps & { ref?: Ref<ScrollViewInstance> }) => (
        <GestureDetector gesture={pull.nativeScrollGesture}>
          <ScrollView
            showsVerticalScrollIndicator={false}
            showsHorizontalScrollIndicator={false}
            {...props}
            // The native preview already tracks the finger. Android's
            // additional stretch distorts the cached timeline underneath.
            overScrollMode={partialPull ? "never" : props.overScrollMode}
            onMomentumScrollEnd={
              props.onMomentumScrollEnd ?? requestMomentumEvents
            }
          />
        </GestureDetector>
      ),
      [pull.nativeScrollGesture]
    );
    // Stable row renderer: same identity across scroll ticks so memoized cards
    // skip re-renders. Depends only on stable callbacks + theme + variant;
    // the alt flag lives in the store and is read inside the row, so toggling
    // it no longer recreates this callback (which used to re-render every
    // mounted card).
    const showCommunityReason =
      variant === "trending" || variant === "personalized";
    // The spacer reserves the composer/editor height; memoized so the list
    // header keeps its identity across scroll renders.
    const listHeader = useMemo(
      () => <View style={{ height: headerHeight }} />,
      [headerHeight]
    );
    const mixedRows = useMemo(
      () =>
        mixedFeedRows(
          incomingFeedRows(posts, incomingIds),
          externalPosts,
          source,
          // Web's Following passes sortBy="server" (ec04294a), so its two
          // sources interleave instead of merging by timestamp. Only Latest
          // is chronological.
          variant === "latest"
        ),
      [externalPosts, incomingIds, posts, source, variant]
    );
    const mixedLatest = variant === "latest" && source === "all";
    const nativeContinues =
      !offline && mixedLatest && hasMore && !sparseTail && status !== "error";
    const externalContinues =
      !offline &&
      mixedLatest &&
      external.hasMore &&
      external.status !== "error" &&
      !external.sourceStatus;
    const {
      rows: freshRows,
      pageNative,
      pageExternal,
    } = useMemo(
      () =>
        latestWindow(
          mixedRows,
          nativeContinues,
          externalContinues,
          resume?.order
        ),
      [mixedRows, nativeContinues, externalContinues, resume]
    );
    // Keep the inputs with the committed order. A render-phase state update
    // must not rebuild the maps, sort or compare every row a second time.

    const provisional =
      isActive &&
      enabled &&
      settledScope !== rowScope &&
      engagedScope !== rowScope &&
      !editorActive &&
      (scrollMemory.get(memoryKey) ?? 0) < 16 &&
      (resume !== undefined ||
        source !== "asm" ||
        !feedCache.get(cacheKey).anchorId);
    const chooseLead =
      provisional &&
      !reading &&
      !offline &&
      variant === "personalized" &&
      source === "all";
    const openingRows = (items: TimelineRow[]) => {
      if (
        provisional &&
        resume &&
        variant !== "latest" &&
        items.some((row) => row.id === resume.id)
      ) {
        return resumeReadingWindow(
          items,
          resume.id,
          resume.following,
          resume.order
        );
      }
      return chooseLead ? freshestOpening(items) : items;
    };
    const [rowState, setRowState] = useState(() => ({
      scope: rowScope,
      input: freshRows,
      chronologicalHead,
      rows: openingRows(freshRows),
    }));
    if (
      provisional &&
      network.ready &&
      !offline &&
      (!includesNativeSource(source) || !nativeOpening) &&
      (!includeBluesky ||
        (external.status === "success" && !external.sourceStatus))
    ) {
      setSettledScope(rowScope);
    }
    const stableRows = rowState.rows;
    if (
      rowState.scope !== rowScope ||
      rowState.input !== freshRows ||
      rowState.chronologicalHead !== chronologicalHead
    ) {
      const previous =
        rowState.scope === rowScope ? stableRows : EMPTY_TIMELINE;
      const ordered =
        chronologicalHead || !previous.length
          ? freshRows
          : orderedTimelineRows(
              false,
              previous,
              freshRows,
              [
                posts.map((post) => `asm:${post.id}`),
                externalPosts.map((post) => `${post.source}:${post.id}`),
              ],
              source === "all" &&
                variant !== "latest" &&
                variant !== "following",
              provisional
            );
      const next = stableTimelineRows(previous, openingRows(ordered));
      if (
        needsTimelineCommit(
          previous,
          next,
          rowState.scope !== rowScope ||
            rowState.chronologicalHead !== chronologicalHead
        )
      ) {
        setRowState({
          scope: rowScope,
          input: freshRows,
          chronologicalHead,
          rows: next,
        });
      }
    }
    const [openGroups, setOpenGroups] = useState<ReadonlySet<string>>(
      () => new Set()
    );
    const { rows, toggles } = useMemo(
      () =>
        groupFeedUpdates(
          stableRows,
          (row) =>
            row.hasThreadChild || row.hasThreadParent ? undefined : row.post,
          openGroups
        ),
      [openGroups, stableRows]
    );
    const {
      slots,
      cacheKey: worldKey,
      tail: worldTail,
      more: moreWorld,
      hasMore: worldHasMore,
      failed: worldFailed,
      fresh: incomingStories,
      accept: acceptWorld,
      reload: reloadWorld,
    } = useWorldHome(
      rows,
      userId ?? "",
      network.scope,
      network.settings.preferences.activeProfileId,
      network.locale,
      Boolean(userId) &&
        isActive &&
        network.ready &&
        variant !== "following" &&
        source === "all",
      variant,
      storyStart
    );
    const firstTimestamp =
      variant === "latest" ? rows[0]?.createdAt : undefined;
    // Recheck held IDs after every tab return. Background tabs never
    // advertise a batch computed before another feed showed those posts.
    const pendingViewer = historyReady ? arrivalViewer : null;
    const pendingNative = useMemo(
      () =>
        pendingViewer && includesNativeSource(source)
          ? homeArrivals.unseen(
              pendingViewer,
              postsAbove(newItems, firstTimestamp),
              (post) => `asm:${post.id}`
            )
          : [],
      [pendingViewer, source, newItems, firstTimestamp]
    );
    const pendingExternal = useMemo(
      () =>
        pendingViewer && includeBluesky
          ? homeArrivals.unseen(
              pendingViewer,
              postsAbove(
                filterExternalRecommendations(external.newItems, excluded),
                firstTimestamp
              ),
              externalArrivalKeys
            )
          : [],
      [
        pendingViewer,
        includeBluesky,
        external.newItems,
        excluded,
        firstTimestamp,
      ]
    );
    const worldFresh = useMemo(
      () =>
        pendingViewer
          ? homeArrivals.unseen(
              pendingViewer,
              incomingStories,
              (story) => `world:${story.key}`
            )
          : [],
      [pendingViewer, incomingStories]
    );
    const nativeNewCount = pendingNative.length;
    const externalNewCount = pendingExternal.length;
    const pendingCount = nativeNewCount + externalNewCount + worldFresh.length;
    const pullAction = homePullAction(isActive, refreshing, pendingCount);
    // This clipped strip has no place in FlashList, its anchor calculations
    // or its visibility callbacks. A probe cannot move the reading position.
    const canPreview = isActive && !editorActive && pullAction === "reveal";
    const pendingRows = useMemo(
      () =>
        canPreview
          ? mixedFeedRows(
              incomingFeedRows(pendingNative, new Set()),
              pendingExternal,
              source,
              variant === "latest"
            )
          : [],
      [canPreview, pendingNative, pendingExternal, source, variant]
    );
    const [expandedPreview, setExpandedPreview] = useState<{
      id: string;
      capacity: number;
    } | null>(null);
    const neighbourId = pendingRows.at(-1)?.id;
    const capacity =
      expandedPreview && expandedPreview.id === neighbourId
        ? expandedPreview.capacity
        : 2;
    const { destination, neighbours: candidates } = useMemo(
      () => homePreviewWindow(pendingRows, capacity),
      [pendingRows, capacity]
    );
    const [handoff, setHandoff] = useState<{
      scope: string;
      id: string;
      height: number;
      items: typeof candidates;
      remaining: number;
    } | null>(null);
    const holding =
      handoff &&
      isActive &&
      handoff.scope === rowScope &&
      rows[0]?.id === handoff.id
        ? handoff
        : null;
    // Keep the exact preview views mounted across the first list layout.
    // Keep the remaining neighbours and at least one next card ready for a
    // second pull. Refill the rest after FlashList mounts the accepted cards.
    useLayoutEffect(() => {
      if (!handoff) {
        return;
      }
      let frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(() => {
          frame = requestAnimationFrame(() => setHandoff(null));
        });
      });
      return () => cancelAnimationFrame(frame);
    }, [handoff]);
    const previewRows = holding
      ? [
          ...candidates
            .slice(-Math.max(1, holding.remaining))
            .filter((row) => !holding.items.some((held) => held.id === row.id)),
          ...holding.items,
        ]
      : candidates;
    const pendingMedia = `pending:${memoryKey}`;
    const destinationHeight = useRef<{ id: string; height: number } | null>(
      null
    );
    const jump = useSharedValue(0);
    const jumping = useSharedValue(false);
    const pillStyle = useAnimatedStyle(() => ({
      opacity: jumping.get() ? 0 : 1,
    }));
    const measured = useRef(new Map<string, number>());
    const gestureSerial = useRef(0);
    const revealIntent = useRef<string | null>(null);
    useLayoutEffect(() => {
      if (traceMobile && revealIntent.current && !returning) {
        mobileMark("home.placed", {
          matched: rows[0]?.id === revealIntent.current,
          offset: Math.round(scrollOffset.get()),
        });
        revealIntent.current = null;
      }
    }, [returning, rows, scrollOffset]);
    // Submit the real list offset in the same layout pass that replaced
    // the measured strip. Waiting for a subsequent layout event shows the
    // full card at zero for one frame before it jumps back to the finger.
    useLayoutEffect(() => {
      const landing = pendingLanding.current;
      if (!landing) {
        return;
      }
      pendingLanding.current = null;
      if (
        !isActive ||
        landing.serial !== gestureSerial.current ||
        rows[0]?.id !== landing.id
      ) {
        return;
      }
      const list = listRef.current;
      if (!list) {
        return;
      }
      pinnedHeaderOffset.set(landing.offset);
      headerScrollOffset?.set(0);
      scrollVisibility.set({ baseline: 0, hidden: false });
      list.scrollToOffset({ offset: landing.offset, animated: false });
      if (traceMobile) {
        const timer = setTimeout(() => {
          mobileMark("home.landing", {
            expected: Math.round(landing.offset),
            offset: Math.round(scrollOffset.get()),
            actual: Math.round(list.getAbsoluteLastScrollOffset()),
          });
        }, 200);
        return () => clearTimeout(timer);
      }
    }, [
      isActive,
      rows,
      pinnedHeaderOffset,
      scrollOffset,
      headerScrollOffset,
      scrollVisibility,
    ]);
    const measureStrip = useCallback(() => {
      const heights: number[] = [];
      for (let index = candidates.length - 1; index >= 0; index -= 1) {
        const height = measured.current.get(candidates[index].id);
        if (!height) {
          break;
        }
        heights.push(height);
      }
      cardHeights.set(heights);
      limitHeight.set(heights.reduce((sum, value) => sum + value, 0));
      return heights;
    }, [cardHeights, limitHeight, candidates]);
    const liveCandidates = useRef(candidates);
    const previousNeighbour = useRef<string | undefined>(undefined);
    useLayoutEffect(() => {
      liveCandidates.current = candidates;
      const adjacent = candidates.at(-1)?.id;
      if (adjacent !== previousNeighbour.current) {
        gestureSerial.current += 1;
        continuationVelocity.set(0);
        strip.set(0);
        jump.set(0);
        jumping.set(false);
      }
      previousNeighbour.current = adjacent;
      measureStrip();
      const keys = new Set(candidates.map((row) => row.id));
      for (const id of measured.current.keys()) {
        if (!keys.has(id)) {
          measured.current.delete(id);
        }
      }
    }, [strip, jump, jumping, measureStrip, candidates, continuationVelocity]);
    const beginReveal = () => {
      if (
        !candidates.length ||
        !enabledRef.current ||
        returnOffset.get() !== RETURN_IDLE
      ) {
        return;
      }
      const limit = candidates.reduce(
        (sum, row) => sum + (measured.current.get(row.id) ?? 0),
        0
      );
      gestureSerial.current += 1;
      const serial = gestureSerial.current;
      mobileMark("home.peek", {
        count: pendingCount,
        measured: candidates.filter((row) => measured.current.has(row.id))
          .length,
      });
      return (travel: number, released?: boolean, settled?: boolean) => {
        if (serial !== gestureSerial.current || !enabledRef.current) {
          return;
        }
        if (!released) {
          strip.set(Math.min(limit, travel));
          return;
        }
        // Match the measurements that were live at release. An image or
        // another row may have finished measuring while the finger moved.
        const queue = liveCandidates.current;
        const neighbours = Array.from(
          queue,
          (_, index) => queue[queue.length - 1 - index]
        );
        const heights = neighbours.map(
          (row) => measured.current.get(row.id) ?? 0
        );
        const target = revealDistance(
          heights,
          travel,
          partialPull && settled === true
        );
        // The measured strip can shrink during a fling. Never cover the
        // receiving list with pixels from a neighbour beyond the landing.
        const exposed = Math.min(travel, target.height);
        const commit = () => {
          if (
            serial !== gestureSerial.current ||
            !enabledRef.current ||
            reader.current.scope !== rowScope ||
            !target.count
          ) {
            return;
          }
          const seen = neighbours.slice(0, target.count);
          const native = seen.flatMap((item) =>
            item.kind === "asm" ? [item.value.post] : []
          );
          const remote = seen.flatMap((item) =>
            item.kind === "asm" ? [] : [item.value]
          );
          // Probes can arrive during the drag. Only the committed queue
          // knows how many remain after these IDs are removed.
          const lead = seen.at(-1);
          const preservePull = partialPull && settled === true;
          const consumed = preservePull ? scrollOffset.get() : 0;
          const offset = preservePull
            ? pullListOffset(target.height, exposed, consumed)
            : 0;
          mobileMark("home.reveal", {
            count: target.count,
            offset: Math.round(offset),
            travel: Math.round(exposed),
            consumed: Math.round(consumed),
            height: Math.round(target.height),
          });
          revealIntent.current = lead?.id ?? null;
          if (
            source === "all" &&
            variant === "personalized" &&
            rows[0] &&
            (!storyStart || !rows.some((row) => row.id === storyStart))
          ) {
            setStoryOrigin({ scope: rowScope, id: rows[0].id });
          }
          returnToTop(true, preservePull);
          // Reuse surviving measured neighbours. Their layout may stay
          // unchanged, so another onLayout is not guaranteed after a pull.
          const next = neighbours[target.count];
          if (preservePull && next) {
            setExpandedPreview({
              id: next.id,
              capacity: previewCapacity(
                heights.slice(target.count),
                viewport.height
              ),
            });
          }
          if (lead && preservePull && stripHandoff && exposed > 0) {
            setHandoff({
              scope: rowScope,
              id: lead.id,
              height: exposed,
              items: [...seen].toReversed(),
              remaining: queue.length - target.count,
            });
          }
          if (lead && offset > 0) {
            pendingLanding.current = { id: lead.id, offset, serial };
          }
          homeArrivals.record(
            viewer,
            seen.flatMap((row) =>
              row.kind === "asm" ? [row.id] : externalArrivalKeys(row.value)
            )
          );
          if (native.length) {
            showNewPosts(new Set(native.map((post) => post.id)));
          }
          if (remote.length) {
            acceptExternalHead(new Set(remote.map((post) => post.id)));
          }
        };
        if (settled) {
          if (!target.count && travel > 0) {
            strip.set(0);
          }
          commit();
          return;
        }
        strip.set(
          withTiming(
            target.height,
            { duration: 130, reduceMotion: ReduceMotion.System },
            (done) => {
              if (done && target.count) {
                scheduleOnRN(commit);
              }
            }
          )
        );
      };
    };
    const revealNewPosts = () => {
      if (
        accepting.current ||
        !enabledRef.current ||
        returnOffset.get() !== RETURN_IDLE
      ) {
        return;
      }
      gestureSerial.current += 1;
      // At the head the destination can paint immediately while React
      // reconciles the accepted rows. A deep return owns its own placement.
      const target = destinationHeight.current;
      const headHeight =
        target && target.id === destination?.id ? target.height : 0;
      const height = destination ? headHeight : limitHeight.get();
      const current = scrollOffset.get();
      const nearby =
        partialPull &&
        canPlaceFeedHead(
          current,
          pinnedHeaderOffset.get(),
          listRef.current?.getWindowSize().height ?? 0
        );
      const ready =
        height > 0 && candidates.length > 0 && (current <= 0 || nearby);
      if (ready) {
        jumping.set(true);
        jump.set(destination ? height : 0);
        strip.set(destination ? 0 : height);
      } else {
        strip.set(0);
      }
      revealIntent.current = destination?.id ?? candidates[0]?.id ?? null;
      accepting.current = true;
      mobileMark("home.accept", {
        count: pendingCount,
        distance: Math.round(current),
        ready,
        ageSeconds: Math.round(
          (Date.now() - visibleLeadTime(destination ?? candidates[0])) / 1000
        ),
      });
      // Keep the existing recycler window until the prepared post lands.
      // Issuing a scroll first would render the previous head in between.
      const direct = nearby && ready && revealIntent.current !== null;
      if (direct && revealIntent.current) {
        headerScrollOffset?.set(0);
        pendingLanding.current = {
          id: revealIntent.current,
          offset: 0,
          serial: gestureSerial.current,
        };
      }
      returnToTop(true, direct);
      haptic();
      // Accept exactly what this pill advertised. The raw probe can also
      // contain filtered rows, old backfill and arrivals from another tab.
      homeArrivals.record(viewer, [
        ...pendingNative.map((post) => `asm:${post.id}`),
        ...pendingExternal.flatMap(externalArrivalKeys),
        ...worldFresh.map((story) => `world:${story.key}`),
      ]);
      if (pendingNative.length) {
        showNewPosts(new Set(pendingNative.map((post) => post.id)));
      }
      if (pendingExternal.length) {
        acceptExternalHead(new Set(pendingExternal.map((post) => post.id)));
      }
      if (worldFresh.length) {
        setStoryOrigin(null);
        acceptWorld();
      }
    };
    const renderContent = useCallback(
      ({ item }: { item: HomeRow }) => {
        if (item.kind === "world") {
          return userId ? (
            <HomeStory
              key={item.value.key}
              story={item.value}
              viewer={userId}
              cacheKey={worldKey}
            />
          ) : null;
        }
        const group = toggles.get(item.id);
        const story = slots.get(item.id);
        return (
          <>
            <FeedRowItem
              cardBorder={theme.cardBorder}
              item={item}
              onMore={handleOpenMore}
              onShare={handleShare}
              showCommunityReason={showCommunityReason}
              viewerId={userId}
            />
            {group ? (
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ expanded: group.expanded }}
                className="min-h-11 flex-row items-center justify-center border-b px-4 py-2 active:opacity-60"
                style={{ borderBottomColor: theme.cardBorder }}
                onPress={() =>
                  setOpenGroups((previous) =>
                    toggleUpdateGroup(previous, group)
                  )
                }
              >
                <Text className="text-primary font-sofiaProSoftBold text-sm">
                  {group.expanded
                    ? "Show fewer updates"
                    : `Show ${group.count} more updates`}
                </Text>
              </Pressable>
            ) : null}
            {story && userId && (
              <HomeStory
                key={story.key}
                story={story}
                viewer={userId}
                cacheKey={worldKey}
              />
            )}
          </>
        );
      },
      [
        slots,
        worldKey,
        toggles,
        setOpenGroups,
        handleOpenMore,
        handleShare,
        showCommunityReason,
        theme.cardBorder,
        userId,
      ]
    );

    const renderRow = useCallback(
      ({ item }: { item: HomeRow }) => (
        <MountedRow mounted={mounted} id={item.id}>
          <EddieScroll value={listRef}>{renderContent({ item })}</EddieScroll>
        </MountedRow>
      ),
      [renderContent]
    );

    // Commit one opening window. Never let the preview flash before the first
    // live response or bring skeletons back on a warm return.
    const [visited, setVisited] = useState(isActive);
    if (isActive && !visited) {
      setVisited(true);
    }
    const [openedScope, setOpenedScope] = useState<string | null>(null);
    const readingReady =
      (network.ready || network.previewing) &&
      userId &&
      userId === user?.id &&
      (resume
        ? rows.some((row) => row.id === resume.id)
        : (reading && rows.some((row) => row.kind === "bluesky")) ||
          (source === "asm" &&
            feedCache.get(cacheKey).restoredWindow &&
            rows.length > 0));
    const waitingForOpening =
      !readingReady &&
      openedScope !== rowScope &&
      !offline &&
      !network.error &&
      ((sessionPending && !user) ||
        !network.ready ||
        (includesNativeSource(source) && nativeOpening) ||
        (includeBluesky && external.status === "loading"));
    const previewVisible = preview === visibleExternal;
    useEffect(() => {
      if (!enabled || !isActive) {
        return;
      }
      if (!waitingForOpening) {
        if (preview && previewVisible && network.ready) {
          showPreview(preview, canOpenAtTop);
        }
        return;
      }
      const delay = openingDelay(
        network.ready && includeBluesky && preview?.[0]
          ? externalLeadDate(preview[0])
          : undefined,
        Date.now()
      );
      const timer = setTimeout(() => {
        mobileMark("home.preview.timeout", { delay });
        if (includeBluesky && preview && network.ready) {
          showPreview(preview, canOpenAtTop);
        }
        setOpenedScope(rowScope);
      }, delay);
      return () => clearTimeout(timer);
    }, [
      enabled,
      isActive,
      includeBluesky,
      network.ready,
      preview,
      rowScope,
      showPreview,
      canOpenAtTop,
      previewVisible,
      waitingForOpening,
    ]);
    if (!waitingForOpening && openedScope !== rowScope && enabled && isActive) {
      setOpenedScope(rowScope);
    }
    useEffect(() => {
      if (waitingForOpening) {
        return;
      }
      const hasVisiblePosts =
        (includesNativeSource(source) && posts.length > 0) ||
        (source !== "asm" && externalPosts.length > 0);
      if (!hasVisiblePosts) {
        restoredScroll.current = false;
        return;
      }
      if (status !== "success" && external.status !== "success") {
        return;
      }
      if (jumpedToTop.current || restoredScroll.current) {
        return;
      }
      if (userDragged.get()) {
        restoredScroll.current = true;
        return;
      }
      if (
        resume &&
        rows.some((row) => row.id === resume.id) &&
        !scrollMemory.has(memoryKey)
      ) {
        restoredScroll.current = true;
        mobileMark("home.position.requested", {
          index: rows.findIndex((row) => row.id === resume.id),
          inset: resume.inset,
          source: resume.id.split(":")[0],
        });
        return;
      }
      // Older mixed bookmarks could point at the second or third visible
      // post. Only the native-only list can safely reuse those bookmarks.
      const anchor =
        source === "asm" ? feedCache.get(cacheKey).anchorId : undefined;
      if (anchor && !scrollMemory.has(memoryKey)) {
        const index = rows.findIndex(
          (row) => nativePostForRow(row)?.id === anchor
        );
        if (index > 0) {
          const timer = setTimeout(() => {
            if (
              userDragged.get() ||
              motion.get() !== "idle" ||
              scrollOffset.get() > 0
            ) {
              return;
            }
            restoredScroll.current = true;
            setAtHead(false);
            void listRef.current?.scrollToIndex({ index, animated: false });
          }, 60);
          return () => clearTimeout(timer);
        }
        if (!posts.length && status !== "success") {
          return;
        }
      }
      const offset = scrollMemory.get(memoryKey) ?? 0;
      if (offset > 0) {
        const timer = setTimeout(() => {
          restoredScroll.current = true;
          if (userDragged.get() || motion.get() !== "idle") {
            return;
          }
          scrollOffset.set(offset);
          scrollVisibility.set({ baseline: offset, hidden: false });
          listRef.current?.scrollToOffset({ animated: false, offset });
        }, 60);
        return () => clearTimeout(timer);
      }
      restoredScroll.current = true;
      // Restore once after content arrives, never on pagination or refresh.
      // oxlint-disable-next-line react/exhaustive-effect-dependencies -- one-shot restore on content arrival, not a subscription
    }, [
      cacheKey,
      waitingForOpening,
      rows,
      memoryKey,
      resume,
      posts.length,
      externalPosts.length,
      external.status,
      source,
      status,
      scrollVisibility,
      scrollOffset,
      motion,
      userDragged,
    ]);

    const waitingForBluesky =
      source === "all" && !rows.length && Boolean(external.sourceStatus);
    const externalPending =
      includeBluesky && (external.status === "loading" || waitingForBluesky);
    const nativePending =
      includesNativeSource(source) &&
      (status === "loading" || (status === "idle" && enabled));
    const hasRows = rows.length > 0;
    const preferencesFailed = !network.ready && Boolean(network.error);
    const availability = preferencesFailed
      ? "error"
      : feedAvailability({
          count: rows.length,
          externalEnabled: source !== "asm",
          externalError: external.status === "error",
          externalLoading: externalPending,
          nativeEnabled: includesNativeSource(source),
          nativeError: status === "error",
          nativeLoading: nativePending,
        });
    const combinedHasMore =
      (includesNativeSource(source) && hasMore) ||
      (source !== "asm" && external.hasMore);
    const sourcesPending = nativePending || externalPending;
    const delivery = useRef({
      scope: rowScope,
      startedAt: 0,
      reported: false,
      painted: false,
    });
    useLayoutEffect(() => {
      if (!isActive || !enabled) {
        return;
      }
      delivery.current = {
        scope: rowScope,
        startedAt: performance.now(),
        reported: false,
        painted: false,
      };
      mobileMark("home.focus", {
        variant,
        source,
        nativeRenderer,
        partialPull,
      });
    }, [isActive, enabled, rowScope, variant, source]);
    const listVisible =
      hasRows &&
      !waitingForOpening &&
      availability !== "loading" &&
      availability !== "error";
    useEffect(() => {
      if (isActive) {
        mobileMark("home.queued", {
          native: nativeNewCount,
          external: externalNewCount,
          externalCandidates: external.newItems.length,
          world: worldFresh.length,
        });
      }
    }, [
      isActive,
      nativeNewCount,
      externalNewCount,
      external.newItems.length,
      worldFresh.length,
    ]);
    const openingPending =
      sourcesPending ||
      !network.ready ||
      (includesNativeSource(source) && nativeOpening);
    useEffect(() => {
      if (!isActive || !enabled) {
        return;
      }
      mobileMark("home.sources", {
        native: status,
        external: external.status,
        openingPending,
      });
    }, [enabled, isActive, status, external.status, openingPending]);
    useEffect(() => {
      if (!isActive || !enabled || !listVisible || offline) {
        return;
      }
      const state = delivery.current;
      if (state.reported || state.scope !== rowScope) {
        return;
      }
      const report = async (durationMs: number) => {
        let cookie: string | null;
        try {
          cookie = await authClient.getCookie();
        } catch {
          return;
        }
        await sendFeedMixReport(
          {
            client: "mobile",
            durationMs,
            mode: discoveryMode(variant),
            sources: rows.slice(0, 20).map((row) => row.kind),
          },
          {
            baseUrl: getApiBaseUrl(),
            headers: withAuthHeaders({ "x-asm-client": "mobile" }, cookie),
          }
        );
      };
      // Require a committed visible cell and a frame boundary. A render with
      // only skeletons, an inactive neighbour or a saved-only preview does not qualify.
      let frame = 0;
      let attempts = 0;
      const sample = () => {
        const list = listRef.current;
        if (!list || !enabledRef.current || delivery.current !== state) {
          return;
        }
        const index = list.getFirstVisibleIndex();
        if (index < 0 || !list.getLayout(index)?.height) {
          if ((attempts += 1) < 30) {
            frame = requestAnimationFrame(sample);
          }
          return;
        }
        if (!state.painted) {
          state.painted = true;
          mobileMark("home.first.layout", {
            ageSeconds: Math.round(
              (Date.now() - visibleLeadTime(rows[0])) / 1000
            ),
            preview: previewVisible || openingPending,
            index,
          });
        }
        if (
          openingPending ||
          external.sourceStatus ||
          (includeBluesky && external.status !== "success") ||
          (includesNativeSource(source) && status !== "success")
        ) {
          return;
        }
        state.reported = true;
        const duration = deliveryDuration(state.startedAt, performance.now());
        const layout = list.getLayout(index);
        if (layout && resume) {
          mobileMark("home.position.result", {
            index,
            matched: rows[index]?.id === resume.id,
            inset: Math.round(
              list.getAbsoluteLastScrollOffset() -
                list.getFirstItemOffset() -
                layout.y
            ),
            expected: resume.inset,
          });
        }
        mobileMark("home.stable.layout", {
          duration: duration ?? -1,
          index,
          ageSeconds: Math.round(
            (Date.now() - visibleLeadTime(rows[0])) / 1000
          ),
        });
        if (duration && userId && source === "all" && variant !== "following") {
          void report(duration);
        }
      };
      frame = requestAnimationFrame(sample);
      return () => cancelAnimationFrame(frame);
    }, [
      enabled,
      isActive,
      rowScope,
      listVisible,
      resume,
      rows,
      source,
      openingPending,
      userId,
      variant,
      previewVisible,
      offline,
      includeBluesky,
      external.sourceStatus,
      external.status,
      status,
    ]);
    useEffect(() => {
      if (!traceMobile || !isActive || !listVisible || !returning) {
        return;
      }
      let frame = 0;
      const sample = () => {
        const list = listRef.current;
        if (!list) {
          return;
        }
        const { startIndex, endIndex } = list.computeVisibleIndices();
        const first = list.getLayout(startIndex);
        const last = list.getLayout(endIndex);
        const top =
          list.getAbsoluteLastScrollOffset() - list.getFirstItemOffset();
        const { height } = list.getWindowSize();
        mobileMark("home.window", {
          startIndex,
          endIndex,
          offset: Math.round(top),
          height,
          gapTop: first
            ? Math.max(0, Math.round(first.y - Math.max(top, 0)))
            : height,
          gapBottom: last
            ? Math.max(0, Math.round(top + height - last.y - last.height))
            : height,
        });
        frame = requestAnimationFrame(sample);
      };
      frame = requestAnimationFrame(sample);
      return () => cancelAnimationFrame(frame);
    }, [isActive, listVisible, returning]);
    const nativeFailed = includesNativeSource(source) && status === "error";
    const externalFailed = source !== "asm" && external.status === "error";
    const sourceDeferred = source === "all" && Boolean(external.sourceStatus);
    const sourceFailed = nativeFailed || externalFailed;
    const sourceFetching =
      (includesNativeSource(source) &&
        (status === "loading-more" || status === "refreshing")) ||
      (source !== "asm" && (external.loadingMore || external.refreshing));
    // Stable callbacks, so the memoized header/footer below keep identity
    // across scroll renders. The Bluesky store methods are stable per store;
    // depending on the whole `external` object would recreate these every
    // render (useBlueskyFeed returns a fresh object) and defeat the memo.
    const retryNative = useCallback(() => {
      if (hasMore && posts.length > 0) {
        fetchNext();
      } else {
        refresh();
      }
    }, [fetchNext, hasMore, posts.length, refresh]);
    // Read once per render: depending on the member expression would make
    // the rule demand the whole `external` object, which is fresh every
    // render and would defeat the memo.
    const externalRetry = external.retry;
    const retryExternal = useCallback(() => {
      void externalRetry();
    }, [externalRetry]);
    const retryFailedSources = useCallback(() => {
      if (nativeFailed) {
        retryNative();
      }
      if (externalFailed) {
        retryExternal();
      }
    }, [externalFailed, nativeFailed, retryExternal, retryNative]);

    const showLoader =
      (includesNativeSource(source) && status === "loading-more") ||
      (source !== "asm" && external.loadingMore) ||
      sourcesPending;
    // Web's feedComplete: no more pages, nothing loading or fetching, and
    // no source failed. A failed Bluesky read never claims "caught up".
    const feedComplete =
      !combinedHasMore &&
      !showLoader &&
      !sourceFetching &&
      !sourceFailed &&
      !sourceDeferred;
    const listRows = useMemo<HomeRow[]>(() => {
      if (!userId || !worldTail.length || (!feedComplete && rows.length)) {
        return rows;
      }
      return [
        ...rows,
        ...worldTail.map((value) => ({
          kind: "world" as const,
          id: `world:${value.key}`,
          value,
        })),
      ];
    }, [rows, userId, worldTail, feedComplete]);
    useEffect(() => {
      if (isActive && visibleRowsChanged(visibleRows.current, listRows)) {
        visibleRows.current = [];
        latestNativeRef.current = new Set();
        listRef.current?.recomputeViewableItems();
      }
    }, [isActive, listRows]);
    const initialIndex = useMemo(
      () => (resume ? listRows.findIndex((row) => row.id === resume.id) : -1),
      [listRows, resume]
    );
    const restoring =
      initialIndex >= 0 && engagedScope !== rowScope && !editorActive;
    const realign = useRef<(() => boolean) | null>(null);
    const alignPosition = useCallback(() => {
      const list = listRef.current;
      if (!resume || initialIndex < 0 || !list) {
        return;
      }
      const valid = () =>
        listRef.current === list &&
        enabledRef.current &&
        !jumpedToTop.current &&
        !reader.current.engaged &&
        !userDragged.get() &&
        reader.current.scope === rowScope &&
        positionForHome(rowScope) === resume;
      let index = initialIndex;
      let corrections = 0;
      const align = () => {
        if (!valid()) {
          return false;
        }
        const { data } = list.props;
        if (data?.[index]?.id !== resume.id) {
          index = data?.findIndex((item) => item.id === resume.id) ?? -1;
        }
        if (index < 0) {
          return false;
        }
        const layout = list.getLayout(index);
        if (!layout?.height) {
          return true;
        }
        const target = homePositionTarget(
          list.getFirstItemOffset(),
          layout,
          resume.inset
        );
        if (Math.abs(list.getAbsoluteLastScrollOffset() - target) > 1) {
          corrections += 1;
          mobileMark("home.position.adjust", {
            index,
            target: Math.round(target),
            actual: Math.round(list.getAbsoluteLastScrollOffset()),
            visible: list.getFirstVisibleIndex(),
          });
          list.scrollToOffset({ offset: target, animated: false });
        }
        return true;
      };
      // FlashList can change height estimates above the saved row long after
      // onLoad, especially when a source finishes or a picture resolves.
      realign.current = align;
      settleHomePosition(align, () => {
        if (!traceMobile || !valid()) {
          return;
        }
        const visible = list.getFirstVisibleIndex();
        const layout = visible >= 0 ? list.getLayout(visible) : undefined;
        if (!layout) {
          return;
        }
        mobileMark("home.position.settled", {
          index: visible,
          targetIndex: index,
          matched: list.props.data?.[visible]?.id === resume.id,
          inset: Math.round(
            list.getAbsoluteLastScrollOffset() -
              list.getFirstItemOffset() -
              layout.y
          ),
          expected: resume.inset,
          corrections,
          rows: list.props.data?.length ?? 0,
        });
      });
    }, [initialIndex, resume, rowScope, userDragged]);
    const publishWindow = useCallback(() => {
      const list = listRef.current;
      if (!list || !isActive || returning) {
        filledEnd.set(0);
        return;
      }
      if (realign.current && !realign.current()) {
        realign.current = null;
      }
      if (Platform.OS !== "android") {
        return;
      }
      const last = lastMountedRow(
        listRows,
        mounted.current,
        list.getFirstVisibleIndex()
      );
      if (last < 0) {
        // A temporarily empty render window cannot extend the previous one.
        return;
      }
      const layout =
        last < listRows.length - 1 ? list.getLayout(last) : undefined;
      if (layout && returnRef.current !== list) {
        returnRef(list);
      }
      filledEnd.set(
        layout ? list.getFirstItemOffset() + layout.y + layout.height : 0
      );
    }, [filledEnd, isActive, listRows, returnRef, returning]);
    // Coalesce viewability changes without waiting for a fling to stop.
    useEffect(() => {
      if (!presented || !isActive || !enabled || offline) {
        prefetch([]);
        return;
      }
      let timer: ReturnType<typeof setTimeout> | undefined;
      const schedule = () => {
        if (timer !== undefined) {
          return;
        }
        timer = setTimeout(() => {
          timer = undefined;
          const start = prefetchStart.current;
          const ahead: FeedPrefetchItem[] = [];
          for (const row of listRows.slice(start, start + 20)) {
            if (row.kind === "world") {
              if (row.value.imageStatus !== "missing") {
                ahead.push({ worldKey: row.value.key });
              }
              continue;
            }
            ahead.push(
              row.kind === "asm"
                ? row.value.post
                : getExternalPostView(row.value)
            );
            const story = slots.get(row.id);
            if (story && story.imageStatus !== "missing" && userId) {
              ahead.push({ worldKey: story.key });
            }
          }
          prefetch(feedPrefetchUrls(ahead, getApiBaseUrl(), pixelWidth));
        }, 48);
      };
      schedulePrefetch.current = schedule;
      schedule();
      return () => {
        clearTimeout(timer);
        schedulePrefetch.current = null;
      };
    }, [
      isActive,
      enabled,
      offline,
      listRows,
      presented,
      slots,
      userId,
      pixelWidth,
      prefetch,
    ]);
    // Keep retry separate from paging a healthy network during a partial outage.
    const fetchExternal = external.fetchNext;
    const continueAvailable = useCallback(() => {
      if (includesNativeSource(source) && !nativeFailed && hasMore) {
        fetchNext();
      } else if (
        source !== "asm" &&
        !externalFailed &&
        external.hasMore &&
        !sourceDeferred
      ) {
        void fetchExternal();
      } else {
        retryFailedSources();
      }
    }, [
      source,
      nativeFailed,
      hasMore,
      fetchNext,
      externalFailed,
      external.hasMore,
      sourceDeferred,
      fetchExternal,
      retryFailedSources,
    ]);
    const manualContinuation =
      combinedHasMore && sourceFailed && !sourceFetching && !showLoader;
    // The Following tab surfaces each source's failure inline above the
    // list; the other tabs share one footer error instead.
    const partialErrors = useMemo<ReactNode[]>(() => {
      const errors: ReactNode[] = [];
      if (variant === "following") {
        if (externalFailed) {
          errors.push(
            <FeedErrorState
              compact
              key="bluesky"
              isRetrying={external.loadingMore}
              message={
                source === "mastodon"
                  ? "Couldn’t load Mastodon posts. Please try again."
                  : "Couldn’t load external posts. Please try again."
              }
              onRetry={retryExternal}
            />
          );
        }
        if (nativeFailed) {
          errors.push(
            <FeedErrorState
              compact
              key="asm"
              message="Some posts couldn’t load right now. Please try again."
              onRetry={retryNative}
            />
          );
        }
      }
      return errors;
    }, [
      external.loadingMore,
      externalFailed,
      nativeFailed,
      retryExternal,
      retryNative,
      variant,
      source,
    ]);
    // Header/footer elements are rebuilt only when their inputs change, so
    // the list does not re-mount its chrome on every scroll render. These
    // memos sit above the early returns: hooks cannot run conditionally.
    const leadStory = slots.get(worldLeadSlot);
    const header = useMemo(
      () =>
        partialErrors.length > 0 || leadStory ? (
          <View>
            {listHeader}
            {partialErrors}
            {leadStory && userId && (
              <HomeStory
                key={leadStory.key}
                story={leadStory}
                viewer={userId}
                cacheKey={worldKey}
              />
            )}
          </View>
        ) : (
          listHeader
        ),
      [listHeader, partialErrors, leadStory, userId, worldKey]
    );
    const footer = useMemo<ReactElement | null>(() => {
      if (offline) {
        return (
          <Text style={[styles.endText, { color: theme.dividerText }]}>
            You’re viewing saved posts
          </Text>
        );
      }
      if (showLoader && !isActive) {
        return null;
      }
      if (showLoader) {
        return <FeedSkeleton count={2} source={source} />;
      }
      if (sourceFailed && variant !== "following") {
        return (
          <View>
            <FeedErrorState
              compact
              message="Some posts couldn’t load. Your loaded posts are still here—please try again."
              onRetry={retryFailedSources}
            />
            {manualContinuation ? (
              <LoadMoreButton onPress={continueAvailable} />
            ) : null}
          </View>
        );
      }
      if (manualContinuation) {
        return <LoadMoreButton onPress={continueAvailable} />;
      }
      if (sparseTail && includesNativeSource(source)) {
        return <LoadMoreButton onPress={fetchNext} />;
      }
      if (sourceDeferred) {
        return (
          <View>
            <Text
              accessibilityLiveRegion="polite"
              style={[styles.endText, { color: theme.dividerText }]}
            >
              Bluesky is temporarily unavailable. ASM posts are still available.
            </Text>
          </View>
        );
      }
      if (feedComplete && worldHasMore) {
        return (
          <LoadMoreButton
            label={worldFailed ? "Retry older stories" : "Load more stories"}
            onPress={() => {
              void moreWorld();
            }}
          />
        );
      }
      if (feedComplete) {
        return (
          <View style={styles.endWrap}>
            <Image
              contentFit="contain"
              source={notFoundImage}
              style={styles.endArt}
            />
            <Text style={[styles.endText, { color: theme.dividerText }]}>
              You&apos;re all caught up!
            </Text>
          </View>
        );
      }
      return null;
    }, [
      offline,
      feedComplete,
      worldHasMore,
      worldFailed,
      moreWorld,
      isActive,
      fetchNext,
      sparseTail,
      manualContinuation,
      continueAvailable,
      retryFailedSources,
      showLoader,
      source,
      sourceDeferred,
      sourceFailed,
      theme.dividerText,
      variant,
    ]);

    // Account-only tabs. For you is ranked from the viewer's own signals and
    // Following is their people, so neither means anything without an account;
    // the tab stays tappable (a guest discovers the feature) but the feed is
    // replaced by a sign-in prompt, matching web's AuthPromptCard.
    if ((variant === "following" || variant === "personalized") && !user) {
      const copy = EMPTY_COPY[variant];
      return (
        <View
          style={[
            styles.centerWrap,
            { paddingBottom: bottomInset + HEADER_BAR_HEIGHT },
          ]}
        >
          <AuthPromptCard
            description={
              variant === "following"
                ? GUEST_FOLLOWING_DESCRIPTION
                : copy.description
            }
            imageSize={128}
            title={
              variant === "personalized"
                ? "Log in for a feed made for you"
                : "Log in to see your feed"
            }
          />
        </View>
      );
    }

    // Warm neighbouring data without mounting entire video and image trees
    // before the first visit. Keep visited lists for native scroll restoration.
    // The shared editor stays above loading and empty feeds as well as populated lists.
    if (
      (!visited || waitingForOpening || availability === "loading") &&
      !isActive
    ) {
      return enabled ? (
        <FeedState>
          {listHeader}
          <FeedSkeleton animate={false} count={2} />
        </FeedState>
      ) : null;
    }
    if (offline && !hasRows) {
      return (
        <FeedState>
          {listHeader}
          <Text style={[styles.endText, { color: theme.dividerText }]}>
            No saved posts here yet. This feed will update when you’re back
            online.
          </Text>
        </FeedState>
      );
    }
    if (waitingForOpening || availability === "loading") {
      return (
        <FeedState>
          {listHeader}
          {waitingForBluesky && !external.refreshing ? (
            <LoadMoreButton label="Retry feed" onPress={retryExternal} />
          ) : null}
          <FeedSkeleton count={4} source={source} />
        </FeedState>
      );
    }

    if (availability === "error") {
      let message =
        "We couldn’t load your feed right now. Please try again in a moment.";
      if (preferencesFailed) {
        message = "We couldn’t load your feed preferences. Please try again.";
      } else if (variant === "following") {
        message =
          "We couldn’t load posts from the people you follow. Please try again.";
      }
      return (
        <FeedState>
          {listHeader}
          <View
            style={{ flex: 1, paddingBottom: bottomInset + HEADER_BAR_HEIGHT }}
          >
            <FeedErrorState
              message={message}
              onRetry={() => {
                if (preferencesFailed) {
                  void network.refetch();
                } else {
                  retryFailedSources();
                }
              }}
            />
          </View>
        </FeedState>
      );
    }

    if (
      availability === "empty" &&
      !combinedHasMore &&
      !externalPending &&
      !listRows.length
    ) {
      const copy = EMPTY_COPY[variant];
      // Web's home feed swaps to an interest-profile message whenever the
      // reader's network settings narrow the ranked feeds.
      const interestScoped =
        respectInterests &&
        activeNetworkInterests(network.settings.preferences).length > 0;
      const title = interestScoped
        ? "No Fleets match this profile yet."
        : copy.title;
      const description = interestScoped
        ? "Try another profile or add interests in Network settings."
        : copy.description;
      return (
        <FeedState>
          {listHeader}
          <View
            style={[
              styles.centerWrap,
              { paddingBottom: bottomInset + HEADER_BAR_HEIGHT },
            ]}
          >
            <Image
              contentFit="contain"
              source={noFeedImage}
              style={styles.emptyArt}
            />
            <Text style={[styles.emptyTitle, { color: theme.dividerText }]}>
              {title}
            </Text>
            {description ? (
              <Text style={[styles.emptyBody, { color: theme.dividerText }]}>
                {description}
              </Text>
            ) : null}
          </View>
        </FeedState>
      );
    }
    // Web's Following renders two pills (following.tsx), one per head probe.
    // For you and Latest (home-feed.tsx) render one pill that merges both
    // heads' authors (deduped by id) and sums their counts.
    const nativeAuthors: PillAuthor[] = pillAuthors(pendingNative);
    const externalAuthors: PillAuthor[] = pillAuthors(
      pendingExternal.slice(0, 3).map(getExternalPostView)
    );
    const splitPills = variant === "following";
    const mergedAuthors: PillAuthor[] = [
      ...new Map(
        [
          ...(includesNativeSource(source) ? nativeAuthors : []),
          ...(source === "asm" ? [] : externalAuthors),
        ].map((author) => [author.id, author] as const)
      ).values(),
    ];

    return (
      <FeedMediaScope.Provider value={memoryKey}>
        <GestureDetector gesture={pull.gesture}>
          <View
            collapsable={false}
            style={styles.listWrap}
            onTouchStartCapture={() => {
              pillOrigin.set(-1);
            }}
            onTouchStart={() => {
              gestureSerial.current += 1;
              pendingLanding.current = null;
              if (handoff) {
                setHandoff(null);
              }
              engageReader();
            }}
          >
            {/* Keep the feed fixed while the refresh chip animates above it. */}
            <FeedViewport
              blurTarget={blurTarget}
              headerHeight={headerHeight}
              handoffHeight={holding?.height}
              strip={strip}
              jump={jump}
              jumping={jumping}
              background={theme.containerBg}
              adjacent={
                previewRows.length ? (
                  <FeedMediaScope.Provider value={pendingMedia}>
                    {previewRows.map((item) => (
                      <View
                        key={item.id}
                        collapsable={false}
                        onLayout={(event) => {
                          measured.current.set(
                            item.id,
                            event.nativeEvent.layout.height
                          );
                          const heights = measureStrip();
                          if (
                            Platform.OS === "android" &&
                            partialPull &&
                            neighbourId &&
                            candidates.length < pendingRows.length &&
                            heights.length === candidates.length
                          ) {
                            const next = previewCapacity(
                              heights,
                              viewport.height
                            );
                            if (next > capacity) {
                              setExpandedPreview({
                                id: neighbourId,
                                capacity: next,
                              });
                            }
                          }
                        }}
                      >
                        <FeedRowItem
                          item={item}
                          cardBorder={theme.cardBorder}
                          onMore={handleOpenMore}
                          onShare={handleShare}
                          showCommunityReason={showCommunityReason}
                          viewerId={userId}
                        />
                      </View>
                    ))}
                  </FeedMediaScope.Provider>
                ) : null
              }
              destination={
                destination ? (
                  <View
                    collapsable={false}
                    key={destination.id}
                    onLayout={(event) => {
                      destinationHeight.current = {
                        id: destination.id,
                        height: event.nativeEvent.layout.height,
                      };
                    }}
                  >
                    <FeedMediaScope.Provider value={pendingMedia}>
                      <FeedRowItem
                        item={destination}
                        cardBorder={theme.cardBorder}
                        onMore={handleOpenMore}
                        onShare={handleShare}
                        showCommunityReason={showCommunityReason}
                        viewerId={userId}
                      />
                    </FeedMediaScope.Provider>
                  </View>
                ) : null
              }
            >
              <AnimatedFeedList
                keyboardShouldPersistTaps="handled"
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={{
                  paddingBottom: bottomInset,
                }}
                data={listRows}
                onLoad={alignPosition}
                initialScrollIndex={
                  initialIndex >= 0 ? initialIndex : undefined
                }
                initialScrollIndexParams={
                  initialIndex >= 0 && resume
                    ? { viewOffset: resume.inset }
                    : undefined
                }
                maintainVisibleContentPosition={
                  returning || restoring || provisional || atHead
                    ? freeScroll
                    : feedAnchor
                }
                drawDistance={
                  returning
                    ? 0
                    : feedDrawDistance(
                        viewport.height,
                        isActive,
                        presented,
                        atHead
                      )
                }
                decelerationRate="normal"
                onCommitLayoutEffect={
                  Platform.OS === "android" || restoring
                    ? publishWindow
                    : undefined
                }
                maxItemsInRecyclePool={recyclePoolLimit}
                keyExtractor={feedRowKey}
                getItemType={feedRowType}
                onEndReached={() => {
                  // A failed source waits for the reader's retry instead of
                  // re-firing on every end-reached, like web's manual gate.
                  if (
                    !feedRenderPolicy({
                      active: isActive,
                      initialLoading: sourcesPending && !rows.length,
                      offset: scrollOffset.get(),
                      paging:
                        (!pageNative || status === "loading-more") &&
                        (!pageExternal || external.loadingMore),
                      pendingHeadCount: 0,
                      refreshing,
                    }).loadTail
                  ) {
                    return;
                  }
                  if (
                    feedComplete &&
                    worldHasMore &&
                    !worldFailed &&
                    !offline
                  ) {
                    void moreWorld();
                    return;
                  }
                  if (
                    pageNative &&
                    status !== "loading-more" &&
                    includesNativeSource(source) &&
                    !sparseTail &&
                    status !== "error"
                  ) {
                    fetchNext();
                  }
                  if (
                    pageExternal &&
                    !external.loadingMore &&
                    source !== "asm" &&
                    external.status !== "error"
                  ) {
                    void external.fetchNext();
                  }
                }}
                onEndReachedThreshold={FEED_PREFETCH_SCREENS}
                onScroll={handleScroll}
                onViewableItemsChanged={handleViewableItemsChanged}
                ref={listRef}
                renderItem={renderRow}
                renderScrollComponent={renderScrollComponent}
                scrollEventThrottle={16}
                showsVerticalScrollIndicator={SHOWS_SCROLL_INDICATOR}
                viewabilityConfig={STABLE_VIEWABILITY}
                viewabilityConfigCallbackPairs={prefetchVisibility}
                ListFooterComponent={footer ?? undefined}
                // The spacer and editor move together; preserving the visible
                // spacer prevents typing from scrolling the editor out of view.
                ListHeaderComponent={header ?? undefined}
              />
            </FeedViewport>
            <Animated.View
              pointerEvents="box-none"
              style={[
                StyleSheet.absoluteFill,
                { zIndex: 6, transform: [{ translateY: noticeOffset }] },
              ]}
            >
              <Reanimated.View
                pointerEvents="box-none"
                onTouchStart={() => {
                  if (partialPull && pinnedHeaderOffset.get() > 0) {
                    pillOrigin.set(scrollOffset.get());
                  }
                }}
                style={[StyleSheet.absoluteFill, noticeStyle, pillStyle]}
              >
                {pullAction === "refresh" || pullAction === "refreshing"
                  ? pull.loader
                  : null}
                {pullAction === "reveal" && !splitPills ? (
                  <PullPill
                    neighbours={candidates}
                    heights={cardHeights}
                    distance={strip}
                    background={theme.containerBg}
                    blurTarget={blurTarget}
                    ranked={variant !== "latest"}
                    authors={mergedAuthors}
                    count={pendingCount}
                    onPress={revealNewPosts}
                  />
                ) : null}
                {pullAction === "reveal" && splitPills && nativeNewCount > 0 ? (
                  <PullPill
                    neighbours={candidates}
                    heights={cardHeights}
                    distance={strip}
                    background={theme.containerBg}
                    blurTarget={blurTarget}
                    authors={nativeAuthors}
                    source="native"
                    count={nativeNewCount}
                    onPress={revealNewPosts}
                  />
                ) : null}
                {pullAction === "reveal" &&
                splitPills &&
                externalNewCount > 0 ? (
                  <PullPill
                    neighbours={candidates}
                    heights={cardHeights}
                    distance={strip}
                    background={theme.containerBg}
                    blurTarget={blurTarget}
                    authors={externalAuthors}
                    source="external"
                    count={externalNewCount}
                    onPress={revealNewPosts}
                    style={nativeNewCount > 0 ? { top: 60 } : undefined}
                  />
                ) : null}
              </Reanimated.View>
            </Animated.View>
            <ShareSheet onClose={handleCloseShare} post={sharePost} />
            <MoreMenu
              anchor={moreTarget?.anchor ?? null}
              entries={
                moreTarget
                  ? buildMoreEntries({
                      post: moreTarget.post,
                      showCaptions,
                      showingAlt: moreAltShown,
                      viewerId: user?.id,
                    })
                  : []
              }
              onAction={handleMoreAction}
              onClose={handleCloseMore}
            />
            {overflow.dialogs}
          </View>
        </GestureDetector>
      </FeedMediaScope.Provider>
    );
  }
);

FeedList.displayName = "FeedList";

export function clearFeedScrollMemory(): void {
  scrollMemory.clear();
}

const styles = StyleSheet.create({
  centerWrap: {
    alignItems: "center",
    flex: 1,
    justifyContent: "center",
    padding: 24,
  },
  emptyArt: {
    height: 160,
    width: "100%",
  },
  emptyBody: {
    fontFamily: "SofiaProReg",
    fontSize: 12,
    fontWeight: "normal",
    marginTop: 8,
    textAlign: "center",
  },
  emptyTitle: {
    fontFamily: "SofiaProMed",
    fontSize: 14,
    fontWeight: "normal",
    marginTop: 12,
    textAlign: "center",
  },
  endArt: {
    height: 160,
    width: "100%",
  },
  endText: {
    fontFamily: "SofiaProReg",
    fontSize: 14,
    fontWeight: "normal",
    marginTop: 8,
    textAlign: "center",
  },
  endWrap: {
    alignItems: "center",
    paddingHorizontal: 16,
    paddingVertical: 56,
  },
  listWrap: {
    flex: 1,
    position: "relative",
  },
  loadMore: { alignItems: "center", padding: 16 },
  loadMorePill: { height: 36, paddingHorizontal: 16 },
  loadMorePressed: { transform: [{ translateY: 1 }] },
  loadMoreText: { color: "#ffffff", fontFamily: "SofiaProMed", fontSize: 14 },
  stateWrap: {
    flex: 1,
  },
});
