import { worldSorts } from "@asm/ui/lib/world-filters";
import type { WorldSort } from "@asm/ui/lib/world-filters";
import { outlets, sources } from "@asm/ui/lib/world-stories";
import type { WorldEntry, Outlet, WorldStory } from "@asm/ui/lib/world-stories";
import { useIsFocused, useLocalSearchParams, useRouter } from "expo-router";
import {
  ChartNoAxesColumn,
  Check,
  Settings2,
  History,
} from "lucide-react-native";
import { useCallback, useEffect, useRef, useState } from "react";
import { FlatList, Pressable, Text, View } from "react-native";
import { GestureDetector } from "react-native-gesture-handler";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { toast } from "@/components/feedback/toast";
import { DialogPanel } from "@/components/surface/dialog-panel";
import { IconButton3D } from "@/components/surface/icon-button-3d";
import { authClient } from "@/features/auth/lib/auth-client";
import { useSessionContext } from "@/features/auth/state/session";
import {
  bookmarkChanged,
  onBookmarkChange,
} from "@/features/bookmarks/lib/bookmark-changes";
import { FeedTabs } from "@/features/feed/components/feed-tabs";
import { resetHeaderScroll } from "@/features/feed/lib/header-visibility";
import { HnFeedSkeleton } from "@/features/hackernews/components/hn-feed-skeleton";
import { HnSearchBar } from "@/features/hackernews/components/hn-search-bar";
import { MobileBottomNav } from "@/features/home/components/mobile-bottom-nav";
import { useNetworkSettings } from "@/features/network/state/use-network-settings";
import { ResourceCache } from "@/lib/cache/resource-cache";
import { useCachedResource } from "@/lib/cache/use-cached-resource";
import { openExternalUrl } from "@/lib/interaction/open-url";
import { swipeTab } from "@/lib/interaction/tab-swipe";
import { useTabSwipe } from "@/lib/interaction/use-tab-swipe";
import { getApiBaseUrl } from "@/lib/network/api-env";
import { registerViewerCache } from "@/lib/offline/logout";
import { useAppTheme } from "@/theme";

import { feedCache, useWorldPages } from "./use-world-pages";
import { fetchSavedKeys, savedKey, setWorldBookmark } from "./world-api";
import { WorldCard } from "./world-card";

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
const tabs = ["all", ...sources] as const;
const definitions = tabs.map((value) => ({
  value,
  label: value === "all" ? "All" : outlets[value],
}));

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
  const [sort, setSort] = useState<WorldSort>("Mixed");
  const router = useRouter();
  const [statsOpen, setStatsOpen] = useState(false);
  const [tuning, setTuning] = useState(false);
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [height, setHeight] = useState(56);
  const [refreshing, setRefreshing] = useState(false);
  const pending = useRef(new Set<string>());
  const list = useRef<FlatList<WorldEntry>>(null);
  const network = useNetworkSettings();
  const feed = useWorldPages(
    new URLSearchParams({ source: selected, sort, q: query }).toString(),
    user?.id ?? "",
    network.scope,
    network.locale,
    true,
    focused
  );
  const { cacheKey, load } = feed;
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
    if (!focused) {
      return;
    }
    resetHeaderScroll();
    function refreshStale() {
      void feedCache.load(cacheKey, load);
      if (savedId) {
        void savedCache.load(savedId, loadKeys);
      }
    }
    refreshStale();
  }, [focused, cacheKey, load, savedId, loadKeys]);
  useEffect(() => {
    const timer = setTimeout(() => setQuery(search.trim()), 200);
    return () => clearTimeout(timer);
  }, [search]);
  const items = stories ?? [];
  const overview = statsOpen ? feed.data?.overview : null;
  useEffect(() => {
    if (savedId && stories?.some((item) => item.hnId)) {
      void savedCache.load(savedId, loadKeys, true);
    }
  }, [savedId, stories, loadKeys]);
  const swipe = useTabSwipe(
    useCallback(
      (direction: -1 | 1) =>
        setSelected((current) => swipeTab(tabs, current, direction)),
      []
    )
  );
  async function toggle(story: WorldStory) {
    const key = savedKey(story);
    if (!user || !saved.data || pending.current.has(key)) {
      return;
    }
    const save = !saved.data.has(key);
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
  }
  async function refresh() {
    setRefreshing(true);
    await Promise.all([feed.reload(), saved.reload()]);
    setRefreshing(false);
  }
  async function visit(story: WorldStory) {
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
      feedCache.markStale(cacheKey);
    }
  }
  return (
    <View
      style={{
        flex: 1,
        paddingTop: insets.top,
        backgroundColor: theme.containerBg,
      }}
    >
      <View className="flex-row items-center gap-2 pr-3">
        <View style={{ flex: 1 }}>
          <FeedTabs
            active={selected}
            tabs={definitions}
            onChange={setSelected}
            scrollable
            alignment="start"
            bordered={false}
          />
        </View>
        <IconButton3D
          size={36}
          icon={Settings2}
          accessibilityLabel={`Sort World by ${sort}`}
          onPress={() => setTuning(true)}
        />
      </View>
      <View className="flex-row items-center gap-2 px-3 py-2">
        <View style={{ flex: 1 }}>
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
        <IconButton3D
          icon={ChartNoAxesColumn}
          accessibilityLabel="World stats and popular stories"
          size={36}
          onPress={() => setStatsOpen(true)}
        />
      </View>
      {overview && (
        <DialogPanel
          title={`${selected === "all" ? "World" : outlets[selected]} Stats`}
          description={
            overview.ranked
              ? "Popular stories"
              : "Showing feed order until activity arrives."
          }
          onClose={() => setStatsOpen(false)}
        >
          <View className="mb-3 flex-row gap-2">
            {Object.entries(overview.stats).map(([label, value]) => (
              <View
                key={label}
                className="flex-1 items-center rounded-xl py-2"
                style={{ backgroundColor: theme.containerBg }}
              >
                <Text
                  style={{
                    color: "#ef801b",
                    fontFamily: "SofiaProBold",
                    fontSize: 19,
                  }}
                >
                  {value}
                </Text>
                <Text style={{ color: theme.dividerText, fontSize: 12 }}>
                  {label}
                </Text>
              </View>
            ))}
          </View>
          {overview.popular.slice(0, 5).map((story) => (
            <Pressable
              key={story.key}
              accessibilityRole="link"
              className="gap-1 py-2"
              onPress={() => {
                void visit(story);
                void openExternalUrl(story.url);
              }}
            >
              <Text
                numberOfLines={2}
                style={{ color: theme.inputText, fontFamily: "SofiaProMed" }}
              >
                {story.title}
              </Text>
              <Text style={{ color: theme.dividerText, fontSize: 12 }}>
                {outlets[story.source]}
                {overview.ranked &&
                  ` · ${selected === "hackernews" ? story.points : (feed.data?.opens[story.key] ?? 0)} ${selected === "hackernews" ? "points" : "opens"}`}
              </Text>
            </Pressable>
          ))}
          {user && (
            <Pressable
              className="mt-2 flex-row items-center gap-2 py-2"
              onPress={() => {
                setStatsOpen(false);
                router.push("/history");
              }}
            >
              <History color={theme.dividerText} size={16} />
              <Text
                style={{ color: theme.inputText, fontFamily: "SofiaProMed" }}
              >
                Recently visited posts
              </Text>
            </Pressable>
          )}
        </DialogPanel>
      )}
      {tuning && (
        <DialogPanel
          title="Feed tuning"
          description="Sort World stories"
          onClose={() => setTuning(false)}
        >
          {worldSorts.map((option) => (
            <Pressable
              key={option}
              accessibilityRole="button"
              accessibilityState={{ selected: option === sort }}
              className="flex-row items-center justify-between rounded-xl px-3 py-3"
              style={{
                backgroundColor: option === sort ? "#ed7312" : "transparent",
              }}
              onPress={() => {
                setSort(option);
                setTuning(false);
              }}
            >
              <Text
                style={{
                  fontFamily: "SofiaProMed",
                  color: option === sort ? "white" : theme.inputText,
                }}
              >
                {option}
              </Text>
              {option === sort && <Check size={16} color="white" />}
            </Pressable>
          ))}
        </DialogPanel>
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
                list.current?.scrollToOffset({ offset: 0, animated: false });
              }}
            >
              <Text
                style={{ fontFamily: "SofiaProMed", color: theme.inputText }}
              >
                ↑ Show new stories
              </Text>
            </Pressable>
          )}
          <FlatList
            ref={list}
            key={JSON.stringify([selected, sort, query])}
            data={items}
            onEndReached={feed.failed ? undefined : feed.more}
            onEndReachedThreshold={0.8}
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
            renderItem={({ item }) => (
              <WorldCard
                story={item}
                now={feed.fetchedAt}
                saved={saved.data?.has(savedKey(item))}
                onSave={() => toggle(item)}
                onVisit={() => visit(item)}
              />
            )}
          />
        </View>
      </GestureDetector>
      <MobileBottomNav onHeightChange={setHeight} />
    </View>
  );
}
