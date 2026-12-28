import { worldSorts } from "@asm/ui/lib/world-filters";
import type { WorldSort } from "@asm/ui/lib/world-filters";
import {
  categoryOfOutlet,
  outlets,
  outletsInCategory,
  outletThemes,
  sources,
  worldCategories,
} from "@asm/ui/lib/world-stories";
import type {
  WorldCategory,
  WorldEntry,
  Outlet,
  WorldStory,
} from "@asm/ui/lib/world-stories";
import { Image } from "expo-image";
import { useIsFocused, useLocalSearchParams, useRouter } from "expo-router";
import * as SecureStore from "expo-secure-store";
import {
  ChartNoAxesColumn,
  Check,
  EyeOff,
  LayoutGrid,
  Pin,
  Settings2,
  History,
} from "lucide-react-native";
import { useCallback, useEffect, useRef, useState } from "react";
import { FlatList, Pressable, ScrollView, Text, View } from "react-native";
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
import { WorldCard, logoFiles } from "./world-card";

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
const PREFS_KEY = "asm-world-prefs-v1";
const categoryDefinitions = worldCategories.map((value) => ({
  value,
  label: value,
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
  const [category, setCategory] = useState<WorldCategory>(() => {
    const initial = sources.find((item) => item === params.source);
    return initial ? categoryOfOutlet(initial) : "All";
  });
  const [pinned, setPinned] = useState<Outlet[]>([]);
  const [muted, setMuted] = useState<Outlet[]>([]);
  const [sort, setSort] = useState<WorldSort>("Mixed");
  const router = useRouter();
  const [statsOpen, setStatsOpen] = useState(false);
  const [tuning, setTuning] = useState(false);
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [height, setHeight] = useState(56);
  const [refreshing, setRefreshing] = useState(false);
  const pending = useRef(new Set<string>());
  const prefsDirty = useRef(false);
  const list = useRef<FlatList<WorldEntry>>(null);
  const network = useNetworkSettings();
  const activeCategory: WorldCategory =
    selected === "all" ? category : categoryOfOutlet(selected);
  const categoryOutlets =
    activeCategory === "All" ? [] : outletsInCategory(activeCategory);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const raw = await SecureStore.getItemAsync(PREFS_KEY);
        if (!active || prefsDirty.current || !raw) {
          return;
        }
        const parsed = JSON.parse(raw) as {
          muted?: unknown;
          pinned?: unknown;
        };
        const allowed = new Set<string>(sources);
        const clean = (value: unknown) =>
          Array.isArray(value)
            ? value.filter(
                (item): item is Outlet =>
                  typeof item === "string" && allowed.has(item)
              )
            : [];
        setPinned(clean(parsed.pinned));
        setMuted(clean(parsed.muted));
      } catch {
        // Ignore unavailable secure store.
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const persistPrefs = useCallback(
    (nextPinned: Outlet[], nextMuted: Outlet[]) => {
      prefsDirty.current = true;
      setPinned(nextPinned);
      setMuted(nextMuted);
      void SecureStore.setItemAsync(
        PREFS_KEY,
        JSON.stringify({ muted: nextMuted, pinned: nextPinned })
      ).catch(() => null);
    },
    []
  );

  const togglePin = useCallback(
    (outlet: Outlet) => {
      const nextPinned = pinned.includes(outlet)
        ? pinned.filter((item) => item !== outlet)
        : [...pinned, outlet];
      const nextMuted = muted.filter((item) => item !== outlet);
      persistPrefs(nextPinned, nextMuted);
    },
    [muted, persistPrefs, pinned]
  );

  const toggleMute = useCallback(
    (outlet: Outlet) => {
      const nextMuted = muted.includes(outlet)
        ? muted.filter((item) => item !== outlet)
        : [...muted, outlet];
      const nextPinned = pinned.filter((item) => item !== outlet);
      persistPrefs(nextPinned, nextMuted);
    },
    [muted, persistPrefs, pinned]
  );

  const queryParams = new URLSearchParams({
    category: activeCategory,
    source: selected,
    sort,
    q: query,
  });
  if (pinned.length) {
    queryParams.set("pinned", pinned.join(","));
  }
  if (muted.length) {
    queryParams.set("muted", muted.join(","));
  }
  const feed = useWorldPages(
    queryParams.toString(),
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
    useCallback((direction: -1 | 1) => {
      setSelected("all");
      setCategory((current) => swipeTab(worldCategories, current, direction));
    }, [])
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
          icon={Settings2}
          accessibilityLabel={`Sort World by ${sort}`}
          onPress={() => setTuning(true)}
        />
      </View>
      {categoryOutlets.length > 0 ? (
        <ScrollView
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
            onPress={() => setSelected("all")}
            style={{
              alignItems: "center",
              backgroundColor:
                selected === "all" ? "#ed7312" : theme.containerBg,
              borderColor: selected === "all" ? "#ed7312" : theme.cardBorder,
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
              onPress={() => setSelected(outlet)}
              style={{
                alignItems: "center",
                backgroundColor:
                  selected === outlet ? "#ed7312" : theme.containerBg,
                borderColor: selected === outlet ? "#ed7312" : theme.cardBorder,
                borderCurve: "continuous",
                borderRadius: 10,
                borderWidth: 1,
                flexDirection: "row",
                gap: 6,
                paddingHorizontal: 10,
                paddingVertical: 6,
              }}
            >
              <View
                style={{
                  alignItems: "center",
                  backgroundColor: "rgba(255,255,255,0.95)",
                  borderRadius: 4,
                  height: 16,
                  justifyContent: "center",
                  overflow: "hidden",
                  padding: 1,
                  width: 16,
                }}
              >
                {outlet === "toi" ? (
                  <Text
                    style={{
                      color: "#dc2626",
                      fontFamily: "SofiaProBold",
                      fontSize: 6.5,
                    }}
                  >
                    TOI
                  </Text>
                ) : (
                  <Image
                    contentFit="contain"
                    source={{
                      uri: `${apiBase}/world/${logoFiles[outlet] ?? `${outlet}.png`}`,
                    }}
                    style={{ borderRadius: 2, height: "100%", width: "100%" }}
                  />
                )}
              </View>
              <Text
                style={{
                  color: selected === outlet ? "white" : theme.dividerText,
                  fontFamily: "SofiaProMed",
                  fontSize: 12,
                }}
              >
                {outlets[outlet]}
              </Text>
            </Pressable>
          ))}
        </ScrollView>
      ) : null}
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
          description="Sort stories and pin or mute outlets"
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
          <Text
            style={{
              color: theme.dividerText,
              fontFamily: "SofiaProBold",
              fontSize: 12,
              marginBottom: 6,
              marginTop: 12,
            }}
          >
            Outlets ({pinned.length} pinned · {muted.length} muted)
          </Text>
          <ScrollView style={{ maxHeight: 240 }}>
            {sources
              .toSorted(
                (a, b) =>
                  Number(muted.includes(a)) -
                  Number(pinned.includes(a)) -
                  (Number(muted.includes(b)) - Number(pinned.includes(b)))
              )
              .map((outlet) => {
                const isPinned = pinned.includes(outlet);
                const isMuted = muted.includes(outlet);
                return (
                  <View
                    className="flex-row items-center gap-2.5 rounded-xl px-2 py-2"
                    key={outlet}
                    style={{
                      backgroundColor: isPinned
                        ? "rgba(249,115,22,0.1)"
                        : "transparent",
                      opacity: isMuted ? 0.6 : 1,
                    }}
                  >
                    <View
                      style={{
                        alignItems: "center",
                        backgroundColor: "rgba(255,255,255,0.95)",
                        borderRadius: 6,
                        height: 24,
                        justifyContent: "center",
                        overflow: "hidden",
                        padding: 2,
                        width: 24,
                      }}
                    >
                      {outlet === "toi" ? (
                        <Text
                          style={{
                            color: "#dc2626",
                            fontFamily: "SofiaProBold",
                            fontSize: 8,
                          }}
                        >
                          TOI
                        </Text>
                      ) : (
                        <Image
                          contentFit="contain"
                          source={{
                            uri: `${apiBase}/world/${logoFiles[outlet] ?? `${outlet}.png`}`,
                          }}
                          style={{
                            borderRadius: 3,
                            height: "100%",
                            width: "100%",
                          }}
                        />
                      )}
                    </View>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text
                        numberOfLines={1}
                        style={{
                          color: isMuted ? theme.dividerText : theme.inputText,
                          fontFamily: "SofiaProMed",
                          fontSize: 13,
                          textDecorationLine: isMuted ? "line-through" : "none",
                        }}
                      >
                        {outlets[outlet]}
                      </Text>
                      <Text
                        numberOfLines={1}
                        style={{
                          color: theme.dividerText,
                          fontFamily: "SofiaProReg",
                          fontSize: 11,
                        }}
                      >
                        {outletThemes[outlet].category}
                      </Text>
                    </View>
                    <View className="flex-row items-center gap-1.5">
                      <Pressable
                        accessibilityLabel={
                          isPinned
                            ? `Unpin ${outlets[outlet]}`
                            : `Pin ${outlets[outlet]}`
                        }
                        accessibilityRole="button"
                        accessibilityState={{ selected: isPinned }}
                        onPress={() => togglePin(outlet)}
                        style={{
                          backgroundColor: isPinned
                            ? "#ed7312"
                            : theme.containerBg,
                          borderColor: isPinned ? "#ed7312" : theme.cardBorder,
                          borderCurve: "continuous",
                          borderRadius: 8,
                          borderWidth: 1,
                          padding: 7,
                        }}
                      >
                        <Pin
                          color={isPinned ? "white" : theme.dividerText}
                          size={14}
                        />
                      </Pressable>
                      <Pressable
                        accessibilityLabel={
                          isMuted
                            ? `Unmute ${outlets[outlet]}`
                            : `Mute ${outlets[outlet]}`
                        }
                        accessibilityRole="button"
                        accessibilityState={{ selected: isMuted }}
                        onPress={() => toggleMute(outlet)}
                        style={{
                          backgroundColor: isMuted
                            ? "rgba(239,68,68,0.16)"
                            : theme.containerBg,
                          borderColor: isMuted ? "#ef4444" : theme.cardBorder,
                          borderCurve: "continuous",
                          borderRadius: 8,
                          borderWidth: 1,
                          padding: 7,
                        }}
                      >
                        <EyeOff
                          color={isMuted ? "#ef4444" : theme.dividerText}
                          size={14}
                        />
                      </Pressable>
                    </View>
                  </View>
                );
              })}
          </ScrollView>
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
            key={JSON.stringify([
              selected,
              activeCategory,
              sort,
              query,
              pinned.join(","),
              muted.join(","),
            ])}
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
