import { SIDEBAR_SWIPE_EDGE } from "@asm/ui/lib/sidebar-swipe";
import {
  worldBrowseParams,
  worldUpdatePreview,
} from "@asm/ui/lib/world-feed-client";
import type { WorldSort } from "@asm/ui/lib/world-filters";
import {
  categoryOfOutlet,
  outlets,
  outletsInCategory,
  sources,
  worldCategories,
} from "@asm/ui/lib/world-stories";
import type {
  WorldCategory,
  WorldEntry,
  Outlet,
  WorldStory,
} from "@asm/ui/lib/world-stories";
import { useIsFocused, useLocalSearchParams } from "expo-router";
import { ArrowUp, LayoutGrid } from "lucide-react-native";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ComponentProps, ReactNode } from "react";
import {
  Animated,
  FlatList,
  Pressable,
  ScrollView,
  Text,
  View,
} from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { toast } from "@/components/feedback/toast";
import { usePullToRefresh } from "@/components/feedback/use-pull-to-refresh";
import { Gradient3D } from "@/components/surface/gradient-3d";
import {
  ORANGE_GRADIENT,
  panel3d,
  orangeSurfaceShadows,
} from "@/components/surface/recipes";
import { SidebarButton } from "@/components/surface/sidebar-button";
import {
  SidebarReveal,
  SidebarHorizontalScroll,
} from "@/components/surface/sidebar-reveal";
import { authClient } from "@/features/auth/lib/auth-client";
import { useSessionContext } from "@/features/auth/state/session";
import {
  bookmarkChanged,
  onBookmarkChange,
} from "@/features/bookmarks/lib/bookmark-changes";
import { FeedTabs } from "@/features/feed/components/feed-tabs";
import { bookmarkFeedback } from "@/features/feed/lib/engagement-feedback";
import {
  HEADER_BAR_HEIGHT,
  resetHeaderScroll,
} from "@/features/feed/lib/header-visibility";
import { useHeaderDrag } from "@/features/feed/lib/use-header-drag";
import {
  HnFeedSkeleton,
  HnFeedSkeletonCard,
} from "@/features/hackernews/components/hn-feed-skeleton";
import { HnSearchBar } from "@/features/hackernews/components/hn-search-bar";
import { MobileBottomNav } from "@/features/home/components/mobile-bottom-nav";
import {
  headerSlide,
  MobileHeader,
} from "@/features/home/components/mobile-header";
import { useNetworkSettings } from "@/features/network/state/use-network-settings";
import { useUnreadNotificationCount } from "@/features/notifications/state/use-unread-count";
import { chipRaised } from "@/features/search/components/spotlight-recipes";
import { ResourceCache } from "@/lib/cache/resource-cache";
import { useCachedResource } from "@/lib/cache/use-cached-resource";
import { swipeTab } from "@/lib/interaction/tab-swipe";
import { useTabSwipe } from "@/lib/interaction/use-tab-swipe";
import { getApiBaseUrl } from "@/lib/network/api-env";
import { registerViewerCache } from "@/lib/offline/logout";
import { useAppTheme } from "@/theme";

import { useOutletPrefs } from "./outlet-prefs";
import { feedCache, useWorldPages } from "./use-world-pages";
import { fetchSavedKeys, savedKey, setWorldBookmark } from "./world-api";
import { WorldCard } from "./world-card";
import { WorldOutletMark } from "./world-outlet-mark";
import { WorldSidebar, WorldSidebarSkeleton } from "./world-sidebar";

const savedCache = new ResourceCache<Set<string>>({
  maxEntries: 3,
  staleMs: 60_000,
});
registerViewerCache(() => savedCache.clear());
onBookmarkChange(({ viewer, postId, saved }) => {
  if (!postId.startsWith("world:")) {
    return;
  }
  const scope = `${getApiBaseUrl()}:${viewer}`;
  const current = savedCache.read(scope).data;
  if (!current) {
    return;
  }
  const next = new Set(current);
  if (saved) {
    next.add(postId.slice(6));
  } else {
    next.delete(postId.slice(6));
  }
  savedCache.setData(scope, next);
});
const categoryDefinitions = worldCategories.map((value) => ({
  value,
  label: value,
}));

function SourceTab({
  label,
  selected,
  outlet,
  onPress,
}: {
  label: string;
  selected: boolean;
  outlet?: Outlet;
  onPress: () => void;
}) {
  const { theme, isDark } = useAppTheme();
  const chip = chipRaised(isDark);
  const color = selected ? "white" : theme.dividerText;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected }}
      onPress={onPress}
      hitSlop={{ top: 6, bottom: 6 }}
      className="active:translate-y-px"
    >
      <Gradient3D
        colors={selected ? ORANGE_GRADIENT : chip.colors}
        radius={8}
        shadows={
          selected
            ? orangeSurfaceShadows(isDark)
            : `0 0 0 1px ${chip.border}, ${chip.shadows}`
        }
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
          paddingHorizontal: 10,
          paddingVertical: 6,
          minHeight: 30,
        }}
      >
        {outlet ? (
          <WorldOutletMark outlet={outlet} size={16} />
        ) : (
          <LayoutGrid size={14} color={color} />
        )}
        <Text
          className="text-xs"
          style={{
            color,
            fontFamily: selected ? "SofiaProBold" : "SofiaProMed",
          }}
        >
          {label}
        </Text>
      </Gradient3D>
    </Pressable>
  );
}

function NewStories({
  stories,
  onPress,
}: {
  stories: WorldEntry[];
  onPress: () => void;
}) {
  const { theme, isDark } = useAppTheme();
  const preview = worldUpdatePreview(stories);
  if (!preview) {
    return null;
  }
  const panel = panel3d(isDark);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Show ${preview.label}`}
      hitSlop={5}
      onPress={onPress}
      className="absolute top-3 z-10 max-w-[94%] flex-row items-center gap-2.5 self-center rounded-full border py-1.5 pr-1.5 pl-2.5 active:translate-y-px"
      style={{
        backgroundColor: panel.background,
        borderColor: panel.border,
        boxShadow: panel.shadows,
      }}
    >
      <View className="flex-row items-center">
        {preview.publishers.map((outlet, index) => (
          <View
            key={outlet}
            className="rounded-lg border-2"
            style={{
              marginLeft: index ? -7 : 0,
              borderColor: panel.background,
            }}
          >
            <WorldOutletMark outlet={outlet} size={21} />
          </View>
        ))}
      </View>
      <Text
        className="font-sofiaProSoftBold shrink text-[13px] tabular-nums"
        style={{ color: theme.inputText }}
      >
        {preview.label}
      </Text>
      <Gradient3D
        colors={ORANGE_GRADIENT}
        shadows={orangeSurfaceShadows(isDark)}
        style={{ width: 26, height: 26 }}
      >
        <ArrowUp color="white" size={16} strokeWidth={2.5} />
      </Gradient3D>
    </Pressable>
  );
}

// FlatList injects its rows and ref into the returned element. Keep them on the
// ScrollView so the native gesture always has exactly one child.
function WorldScrollView({
  gesture,
  ...props
}: ComponentProps<typeof ScrollView> & {
  gesture: ReturnType<typeof usePullToRefresh>["nativeScrollGesture"];
}) {
  return (
    <GestureDetector gesture={gesture}>
      <ScrollView {...props} />
    </GestureDetector>
  );
}

const StoryCard = memo(WorldCard);

export function WorldScreen() {
  const { theme } = useAppTheme();
  const { user } = useSessionContext();
  const focused = useIsFocused();
  const insets = useSafeAreaInsets();
  const apiBase = getApiBaseUrl();
  const params = useLocalSearchParams<{ source?: string }>();
  const [selected, setSelected] = useState<Outlet | "all">(
    () => sources.find((item) => item === params.source) ?? "all"
  );
  const [category, setCategory] = useState<WorldCategory>(() => {
    const initial = sources.find((item) => item === params.source);
    return initial ? categoryOfOutlet(initial) : "All";
  });
  const { pinned, muted, ready } = useOutletPrefs();
  const [sort, setSort] = useState<WorldSort>("Mixed");
  const unreadNotifications = useUnreadNotificationCount(
    user?.id ?? null,
    Boolean(user)
  );
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const followUp = headerSlide.interpolate({
    inputRange: [0, 1],
    outputRange: [0, -HEADER_BAR_HEIGHT],
  });
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [height, setHeight] = useState(56);
  const [refreshing, setRefreshing] = useState(false);
  const pending = useRef(new Set<string>());
  const list = useRef<FlatList<WorldEntry>>(null);
  const network = useNetworkSettings();
  const activeCategory: WorldCategory =
    selected === "all" ? category : categoryOfOutlet(selected);
  const categoryOutlets =
    activeCategory === "All" ? [] : outletsInCategory(activeCategory);

  const queryParams = worldBrowseParams(
    { pinned, muted },
    { category: activeCategory, source: selected, sort, query }
  );
  const enabled = ready && (network.ready || Boolean(network.error));
  const feed = useWorldPages(
    queryParams,
    user?.id ?? "",
    network.scope,
    network.locale,
    enabled,
    focused
  );
  const { cacheKey } = feed;
  const stories = feed.data?.stories;
  const savedId = user && stories ? `${apiBase}:${user.id}` : null;
  const loadKeys = useCallback(
    async () =>
      fetchSavedKeys(stories ?? [], {
        apiBase,
        cookie: await authClient.getCookie(),
      }),
    [apiBase, stories]
  );
  const saved = useCachedResource(savedCache, savedId, loadKeys);
  useEffect(() => {
    if (focused) {
      resetHeaderScroll();
    }
  }, [focused]);
  const displayed = useRef(cacheKey);
  useEffect(() => {
    const timer = setTimeout(() => setQuery(search.trim()), 200);
    return () => clearTimeout(timer);
  }, [search]);
  const items = stories ?? [];
  useEffect(() => {
    if (savedId && stories?.some((item) => item.hnId)) {
      void savedCache.load(savedId, loadKeys, true);
    }
  }, [savedId, stories, loadKeys]);
  const swipe = useTabSwipe(
    useCallback((direction: -1 | 1) => {
      setSelected("all");
      setCategory((current) => swipeTab(worldCategories, current, direction));
    }, []),
    SIDEBAR_SWIPE_EDGE
  );
  const toggle = useCallback(
    async (story: WorldStory) => {
      const key = savedKey(story);
      const keys = savedId && savedCache.read(savedId).data;
      if (!user || !keys || pending.current.has(key)) {
        return;
      }
      const save = !keys.has(key);
      pending.current.add(key);
      let ok = false;
      try {
        ok = await setWorldBookmark(story, save, {
          apiBase,
          cookie: await authClient.getCookie(),
        });
      } catch {
        ok = false;
      }
      pending.current.delete(key);
      if (ok) {
        bookmarkChanged(user.id, `world:${key}`, save);
        toast(bookmarkFeedback(save));
      } else {
        toast({
          title: "Couldn’t update bookmark",
          description: "Please try again.",
          variant: "destructive",
        });
      }
    },
    [user, savedId, apiBase]
  );
  async function refresh() {
    setRefreshing(true);
    await Promise.all([feed.reload(), saved.reload()]).finally(() =>
      setRefreshing(false)
    );
  }
  const headerDrag = useHeaderDrag(focused, 20);
  const pull = usePullToRefresh({
    offsetTop: HEADER_BAR_HEIGHT,
    failed: Boolean(feed.error),
    onRefresh: refresh,
    refreshing,
    updatedMessage: "World updated",
  });
  const { onScrollOffset: reportPullOffset } = pull;
  useEffect(() => {
    if (displayed.current !== cacheKey) {
      displayed.current = cacheKey;
      reportPullOffset(0);
      if (focused) {
        resetHeaderScroll();
      }
      list.current?.scrollToOffset({ offset: 0, animated: false });
    }
  }, [cacheKey, focused, reportPullOffset]);
  const gestures = useMemo(
    // oxlint-disable-next-line react/capitalized-calls -- Gesture.Simultaneous constructs a gesture group.
    () => Gesture.Simultaneous(pull.gesture, swipe),
    [pull.gesture, swipe]
  );
  const { nativeScrollGesture } = pull;
  const renderScrollComponent = useCallback(
    (props: ComponentProps<typeof ScrollView>) => (
      <WorldScrollView {...props} gesture={nativeScrollGesture} />
    ),
    [nativeScrollGesture]
  );
  let footer: ReactNode = null;
  if (feed.failed) {
    footer = (
      <Pressable
        accessibilityRole="button"
        onPress={() => {
          void feed.more();
        }}
      >
        <Text className="text-primary p-4 text-center">
          {feed.errorRefresh ? "Refresh stories" : "Retry loading more"}
        </Text>
      </Pressable>
    );
  } else if (feed.loadingMore) {
    footer = <HnFeedSkeletonCard />;
  }
  let empty: ReactNode = null;
  if (!feed.data && !feed.error) {
    empty = <HnFeedSkeleton />;
  } else if (feed.error) {
    empty = (
      <View className="items-center gap-3 p-6">
        <Text
          style={{
            color: theme.dividerText,
            textAlign: "center",
          }}
        >
          {feed.error}
        </Text>
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            void refresh();
          }}
        >
          <Text className="text-primary font-sofiaProSoftBold text-sm">
            Retry
          </Text>
        </Pressable>
      </View>
    );
  } else {
    empty = (
      <Text
        style={{
          color: theme.dividerText,
          textAlign: "center",
          padding: 24,
        }}
      >
        No matching stories.
      </Text>
    );
  }
  const visit = useCallback(
    async (story: WorldStory) => {
      const response = await fetch(`${apiBase}/api/world?open=${story.key}`, {
        method: "POST",
        headers: { Origin: apiBase },
      }).catch(() => null);
      if (!response?.ok) {
        return;
      }
      const result = await response.json().catch(() => null);
      const current = feedCache.read(cacheKey).data;
      if (
        current &&
        Number.isFinite(result?.count) &&
        current.opens[story.key] !== result.count
      ) {
        feedCache.setData(cacheKey, {
          ...current,
          opens: { ...current.opens, [story.key]: result.count },
        });
      }
    },
    [apiBase, cacheKey]
  );
  const handleToggleSearch = () => {
    if (searchOpen) {
      setSearch("");
      setQuery("");
    }
    setSearchOpen((value) => !value);
  };
  const showAllSources = selected === "all" && activeCategory === "All";
  const sidebar = (
    <WorldSidebar
      page={feed.data}
      loading={!feed.data && !feed.error}
      updated={feed.fetchedAt}
      selected={selected}
      sort={sort}
      onSort={setSort}
      showAllSources={showAllSources}
      onVisit={visit}
      onClose={() => setSidebarOpen(false)}
      onSelectSource={(outlet) => {
        setSearch("");
        setQuery("");
        setSearchOpen(false);
        setCategory(categoryOfOutlet(outlet));
        setSelected(outlet);
        setSidebarOpen(false);
      }}
    />
  );
  return (
    <SidebarReveal
      side="right"
      open={sidebarOpen}
      onOpenChange={setSidebarOpen}
      sidebar={sidebar}
      placeholder={
        <View
          className="flex-1 gap-3 overflow-hidden pr-3 pl-5"
          style={{ paddingTop: insets.top + 12 }}
        >
          <View
            className="h-10 rounded-2xl"
            style={{ backgroundColor: theme.dividerLine }}
          />
          <WorldSidebarSkeleton showAllSources={showAllSources} />
        </View>
      }
    >
      <View style={{ flex: 1, backgroundColor: theme.containerBg }}>
        <MobileHeader
          user={user ? { ...user, username: user.username ?? user.name } : null}
          unreadCount={unreadNotifications}
          onSearchPress={handleToggleSearch}
          searchLabel="Search World"
          searchOpen={searchOpen}
        />
        <Animated.View
          style={{
            zIndex: 4,
            backgroundColor: theme.containerBg,
            marginBottom: -HEADER_BAR_HEIGHT,
            transform: [{ translateY: followUp }],
          }}
        >
          <View
            className="flex-row items-center gap-2 border-b pr-3"
            style={{ borderBottomColor: theme.cardBorder }}
          >
            <View style={{ flex: 1 }}>
              <FeedTabs
                active={activeCategory}
                tabs={categoryDefinitions}
                onChange={(next) => {
                  setCategory(next);
                  setSelected("all");
                }}
                scrollable
                alignment="start"
                bordered={false}
              />
            </View>
            <SidebarButton
              accessibilityLabel="World sidebar"
              onPress={() => setSidebarOpen(true)}
            />
          </View>
          {categoryOutlets.length > 0 ? (
            <SidebarHorizontalScroll>
              <ScrollView
                style={{
                  flexGrow: 0,
                  flexShrink: 0,
                  borderBottomWidth: 1,
                  borderBottomColor: theme.cardBorder,
                }}
                contentContainerStyle={{
                  gap: 6,
                  paddingHorizontal: 12,
                  paddingVertical: 8,
                }}
                horizontal
                showsHorizontalScrollIndicator={false}
              >
                <SourceTab
                  label={`All in ${activeCategory}`}
                  selected={selected === "all"}
                  onPress={() => {
                    setCategory(activeCategory);
                    setSelected("all");
                  }}
                />
                {categoryOutlets.map((outlet) => (
                  <SourceTab
                    key={outlet}
                    outlet={outlet}
                    label={outlets[outlet]}
                    selected={selected === outlet}
                    onPress={() => {
                      setCategory(categoryOfOutlet(outlet));
                      setSelected(outlet);
                    }}
                  />
                ))}
              </ScrollView>
            </SidebarHorizontalScroll>
          ) : null}
          {searchOpen && (
            <View className="px-3 py-2">
              <HnSearchBar
                label="Search World"
                search={search}
                onSearchChange={(value) => {
                  if (!search.trim() && value.trim()) {
                    setSelected("all");
                  }
                  setSearch(value);
                }}
              />
            </View>
          )}
        </Animated.View>
        <GestureDetector gesture={gestures}>
          <View className="flex-1 overflow-hidden" collapsable={false}>
            <FlatList
              renderScrollComponent={renderScrollComponent}
              ref={list}
              scrollEventThrottle={16}
              {...headerDrag.events}
              onScroll={(event) => {
                pull.onScroll(event);
                headerDrag.scroll(event.nativeEvent.contentOffset.y);
              }}
              data={items}
              onEndReached={
                feed.failed || feed.loadingMore ? undefined : feed.more
              }
              onEndReachedThreshold={1.8}
              ListFooterComponent={footer ?? undefined}
              keyExtractor={(story) => story.key}
              initialNumToRender={4}
              maxToRenderPerBatch={4}
              windowSize={5}
              keyboardDismissMode="on-drag"
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
              showsHorizontalScrollIndicator={false}
              alwaysBounceVertical
              overScrollMode="never"
              onScrollEndDrag={() => {
                headerDrag.end();
                pull.onScrollEndDrag();
              }}
              contentContainerStyle={{
                paddingTop: HEADER_BAR_HEIGHT,
                paddingBottom: height + insets.bottom + 24,
              }}
              ListEmptyComponent={empty ?? undefined}
              renderItem={({ item, index }) => (
                <StoryCard
                  story={item}
                  priority={index < 2}
                  now={feed.fetchedAt}
                  saved={saved.data?.has(savedKey(item))}
                  onSave={toggle}
                  onVisit={visit}
                />
              )}
            />
            {!refreshing && feed.fresh.length > 0 && (
              <Animated.View
                pointerEvents="box-none"
                className="absolute inset-x-0 top-0 z-10 h-16"
                style={{
                  top: HEADER_BAR_HEIGHT,
                  transform: [{ translateY: pull.pullShift }],
                }}
              >
                <NewStories
                  stories={feed.fresh}
                  onPress={() => {
                    feed.accept();
                    resetHeaderScroll();
                    list.current?.scrollToOffset({
                      offset: 0,
                      animated: false,
                    });
                  }}
                />
              </Animated.View>
            )}
            {pull.loader}
          </View>
        </GestureDetector>
        <MobileBottomNav onHeightChange={setHeight} />
      </View>
    </SidebarReveal>
  );
}
