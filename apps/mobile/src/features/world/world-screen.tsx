import { SIDEBAR_SWIPE_EDGE } from "@asm/ui/lib/sidebar-swipe";
import { worldBrowseParams } from "@asm/ui/lib/world-feed-client";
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
import { LayoutGrid, PanelRight, Search, X } from "lucide-react-native";
import { memo, useCallback, useEffect, useRef, useState } from "react";
import {
  Animated,
  FlatList,
  Pressable,
  ScrollView,
  Text,
  View,
} from "react-native";
import { GestureDetector } from "react-native-gesture-handler";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { toast } from "@/components/feedback/toast";
import { IconButton3D } from "@/components/surface/icon-button-3d";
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
import {
  HEADER_BAR_HEIGHT,
  reportFeedScroll,
  resetHeaderScroll,
} from "@/features/feed/lib/header-visibility";
import { HnFeedSkeleton } from "@/features/hackernews/components/hn-feed-skeleton";
import { HnSearchBar } from "@/features/hackernews/components/hn-search-bar";
import { MobileBottomNav } from "@/features/home/components/mobile-bottom-nav";
import {
  headerSlide,
  MobileHeader,
} from "@/features/home/components/mobile-header";
import { useNetworkSettings } from "@/features/network/state/use-network-settings";
import { useUnreadNotificationCount } from "@/features/notifications/state/use-unread-count";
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
import { WorldOutletMark, WorldSidebar } from "./world-sidebar";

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
    if (displayed.current !== cacheKey) {
      displayed.current = cacheKey;
      list.current?.scrollToOffset({ offset: 0, animated: false });
    }
  }, [cacheKey]);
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
    await Promise.all([feed.reload(), saved.reload()]);
    setRefreshing(false);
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
  const sidebar = (
    <WorldSidebar
      page={feed.data}
      updated={feed.fetchedAt}
      selected={selected}
      sort={sort}
      onSort={setSort}
      showAllSources={selected === "all" && activeCategory === "All"}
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
    >
      <View style={{ flex: 1, backgroundColor: theme.containerBg }}>
        <MobileHeader
          user={user ? { ...user, username: user.username ?? user.name } : null}
          unreadCount={unreadNotifications}
        />
        <Animated.View
          style={{
            flex: 1,
            marginBottom: -HEADER_BAR_HEIGHT,
            transform: [{ translateY: followUp }],
          }}
        >
          <View className="flex-row items-center gap-2 pr-3">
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
            <IconButton3D
              size={36}
              icon={searchOpen ? X : Search}
              accessibilityLabel={
                searchOpen ? "Close World search" : "Search World"
              }
              onPress={handleToggleSearch}
            />
            <IconButton3D
              size={36}
              icon={PanelRight}
              accessibilityLabel="World sidebar"
              onPress={() => setSidebarOpen(true)}
            />
          </View>
          {categoryOutlets.length > 0 ? (
            <SidebarHorizontalScroll>
              <ScrollView
                style={{ flexGrow: 0, flexShrink: 0 }}
                contentContainerStyle={{
                  gap: 6,
                  paddingHorizontal: 12,
                  paddingVertical: 6,
                }}
                horizontal
                showsHorizontalScrollIndicator={false}
              >
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ selected: selected === "all" }}
                  onPress={() => {
                    setCategory(activeCategory);
                    setSelected("all");
                  }}
                  style={{
                    alignItems: "center",
                    backgroundColor:
                      selected === "all" ? "#ed7312" : theme.containerBg,
                    borderColor:
                      selected === "all" ? "#ed7312" : theme.cardBorder,
                    borderCurve: "continuous",
                    borderRadius: 10,
                    borderWidth: 1,
                    flexDirection: "row",
                    gap: 6,
                    paddingHorizontal: 10,
                    paddingVertical: 6,
                  }}
                >
                  <LayoutGrid
                    color={selected === "all" ? "white" : theme.dividerText}
                    size={14}
                  />
                  <Text
                    style={{
                      color: selected === "all" ? "white" : theme.dividerText,
                      fontFamily: "SofiaProMed",
                      fontSize: 12,
                    }}
                  >
                    All in {activeCategory}
                  </Text>
                </Pressable>
                {categoryOutlets.map((outlet) => (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ selected: selected === outlet }}
                    key={outlet}
                    onPress={() => {
                      setCategory(categoryOfOutlet(outlet));
                      setSelected(outlet);
                    }}
                    style={{
                      alignItems: "center",
                      backgroundColor:
                        selected === outlet ? "#ed7312" : theme.containerBg,
                      borderColor:
                        selected === outlet ? "#ed7312" : theme.cardBorder,
                      borderCurve: "continuous",
                      borderRadius: 10,
                      borderWidth: 1,
                      flexDirection: "row",
                      gap: 6,
                      paddingHorizontal: 10,
                      paddingVertical: 6,
                    }}
                  >
                    <WorldOutletMark outlet={outlet} size={16} />
                    <Text
                      style={{
                        color:
                          selected === outlet ? "white" : theme.dividerText,
                        fontFamily: "SofiaProMed",
                        fontSize: 12,
                      }}
                    >
                      {outlets[outlet]}
                    </Text>
                  </Pressable>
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
          <GestureDetector gesture={swipe}>
            <View style={{ flex: 1 }} collapsable={false}>
              {feed.fresh.length > 0 && (
                <Pressable
                  className="absolute top-2 z-20 self-center rounded-full px-4 py-2"
                  style={{
                    backgroundColor: theme.containerBg,
                    borderWidth: 1,
                    borderColor: theme.cardBorder,
                  }}
                  onPress={() => {
                    feed.accept();
                    list.current?.scrollToOffset({
                      offset: 0,
                      animated: false,
                    });
                  }}
                >
                  <Text
                    style={{
                      fontFamily: "SofiaProMed",
                      color: theme.inputText,
                    }}
                  >
                    ↑ Show new stories
                  </Text>
                </Pressable>
              )}
              <FlatList
                ref={list}
                scrollEventThrottle={16}
                onScroll={(event) => {
                  if (focused) {
                    reportFeedScroll(event.nativeEvent.contentOffset.y, 20);
                  }
                }}
                data={items}
                onEndReached={feed.failed ? undefined : feed.more}
                onEndReachedThreshold={1.8}
                ListFooterComponent={
                  feed.failed ? (
                    <Pressable onPress={refresh}>
                      <Text className="text-primary p-4 text-center">
                        Refresh stories
                      </Text>
                    </Pressable>
                  ) : undefined
                }
                keyExtractor={(story) => story.key}
                initialNumToRender={4}
                maxToRenderPerBatch={4}
                windowSize={5}
                keyboardDismissMode="on-drag"
                keyboardShouldPersistTaps="handled"
                refreshing={refreshing}
                onRefresh={refresh}
                contentContainerStyle={{
                  paddingBottom: height + insets.bottom + 24,
                }}
                ListEmptyComponent={
                  !feed.data && !feed.error ? (
                    <HnFeedSkeleton />
                  ) : (
                    <Text
                      style={{
                        color: theme.dividerText,
                        textAlign: "center",
                        padding: 24,
                      }}
                    >
                      {feed.error ?? "No matching stories."}
                    </Text>
                  )
                }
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
            </View>
          </GestureDetector>
        </Animated.View>
        <MobileBottomNav onHeightChange={setHeight} />
      </View>
    </SidebarReveal>
  );
}
