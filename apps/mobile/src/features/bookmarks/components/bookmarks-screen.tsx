import type { LemmyBookmark } from "@asm/protocols/contracts";
import { hackerNewsCard } from "@asm/protocols/contracts";
import { unavailablePostDetails } from "@asm/protocols/discovery";
import { SIDEBAR_SWIPE_EDGE } from "@asm/ui/lib/sidebar-swipe";
import type { WorldStory } from "@asm/ui/lib/world-stories";
import { Image } from "expo-image";
import { useRouter } from "expo-router";
import {
  ArrowLeft,
  Bookmark,
  Clapperboard,
  Radio,
  Search,
} from "lucide-react-native";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  FlatList,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { GestureDetector } from "react-native-gesture-handler";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import noBookmarksImage from "@/assets/images/nonotibook.webp";
import { toast } from "@/components/feedback/toast";
import { IconButton3D } from "@/components/surface/icon-button-3d";
import { SidebarButton } from "@/components/surface/sidebar-button";
import {
  SidebarReveal,
  useSidebarBack,
} from "@/components/surface/sidebar-reveal";
import { authClient } from "@/features/auth/lib/auth-client";
import { useSessionContext } from "@/features/auth/state/session";
import { LemmyBookmarkButton } from "@/features/communities/components/lemmy-bookmark-button";
import { LemmyMatureNotice } from "@/features/communities/components/lemmy-content";
import { LemmyPostCard } from "@/features/communities/components/lemmy-post";
import { useLemmyViewer } from "@/features/communities/state/use-lemmy";
import { EddieScroll } from "@/features/eddies/components/eddie-scroll";
import { BlueskyPostCard } from "@/features/feed/components/bluesky-post-card";
import {
  FeedSkeleton,
  FeedSkeletonCard,
} from "@/features/feed/components/feed-skeleton";
import { FeedTabs } from "@/features/feed/components/feed-tabs";
import { MoreMenu } from "@/features/feed/components/more-menu";
import type { MenuAnchor } from "@/features/feed/components/more-menu";
import { PostCard } from "@/features/feed/components/post-card";
import { ShareSheet } from "@/features/feed/components/share-sheet";
import { usePostOverflow } from "@/features/feed/components/use-post-overflow";
import type { FeedPost } from "@/features/feed/lib/feed-types";
import { useExternalFollowRevision } from "@/features/feed/state/use-external-follow";
import {
  POST_VIEWABILITY,
  useVisiblePosts,
} from "@/features/feed/state/use-visible-posts";
import { GustRowCard } from "@/features/gusts/components/gust-row-card";
import { HnFeedSkeleton } from "@/features/hackernews/components/hn-feed-skeleton";
import { MobileBottomNav } from "@/features/home/components/mobile-bottom-nav";
import { chip3d } from "@/features/network/components/network-panels/panel-ui";
import { useSearchStore } from "@/features/search/state/search-store";
import { SettingsButton } from "@/features/settings/components/settings-ui";
import {
  fetchSavedWorld,
  savedKey,
  setWorldBookmark,
} from "@/features/world/world-api";
import { WorldCard } from "@/features/world/world-card";
import { ResourceCache } from "@/lib/cache/resource-cache";
import { useCachedResource } from "@/lib/cache/use-cached-resource";
import { swipeTab } from "@/lib/interaction/tab-swipe";
import { useTabSwipe } from "@/lib/interaction/use-tab-swipe";
import { LIST_VIRTUALIZATION_PROPS } from "@/lib/layout/list-virtualization";
import { SHOWS_SCROLL_INDICATOR } from "@/lib/layout/scroll-indicator";
import { getApiBaseUrl } from "@/lib/network/api-env";
import { registerViewerCache } from "@/lib/offline/logout";
import { useAppTheme } from "@/theme";

import { bookmarkChanged, onBookmarkChange } from "../lib/bookmark-changes";
import {
  BOOKMARK_TAB_COPY,
  bookmarkTabCount,
  fetchBookmarkCounts,
  fetchLemmyBookmarks,
  fetchBookmarkedHn,
  fetchBookmarkedPage,
  fetchLikedPage,
} from "../lib/bookmarks-api";
import type { BookmarkCounts, BookmarkTab } from "../lib/bookmarks-api";
import { BookmarksSidebar } from "./bookmarks-sidebar";
import { UnavailablePosts } from "./unavailable-posts";

type SavedStory = WorldStory & { id: string };
type BookmarkItem = FeedPost | SavedStory | LemmyBookmark;
interface BookmarkPage {
  unavailableBluesky?: number;
  unavailableMastodon?: number;
  items: BookmarkItem[];
  nextCursor: string | null;
}
// Web's tab strip: Fleets, Gusts, Lemmy, World, Amplify, text labels with a
// count badge beside every tab but Amplify.
const TABS = [
  { label: "Fleets", value: "posts" },
  { label: "Gusts", value: "gusts" },
  { label: "Lemmy", value: "lemmy" },
  { label: "World", value: "world" },
  { label: "Amplify", value: "likes" },
] as const;
const TAB_ORDER = ["posts", "gusts", "lemmy", "world", "likes"] as const;
const cache = new ResourceCache<BookmarkPage>({
  maxEntries: 20,
  staleMs: 60_000,
});
const isWorldStory = (item: BookmarkItem): item is SavedStory => "key" in item;

async function loadPage(
  tab: BookmarkTab,
  cursor?: string
): Promise<BookmarkPage> {
  const options = {
    apiBase: getApiBaseUrl(),
    cookie: await authClient.getCookie(),
  };
  if (tab === "lemmy") {
    return fetchLemmyBookmarks(options, cursor);
  }
  if (tab === "world") {
    const [world, hn] = await Promise.all([
      fetchSavedWorld(options),
      fetchBookmarkedHn(options),
    ]);
    const legacy: WorldStory[] = hn.map(hackerNewsCard);
    return {
      items: [...world, ...legacy]
        .map((story) => ({ ...story, id: savedKey(story) }))
        .toSorted((a, b) => b.published - a.published),
      nextCursor: null,
    };
  }
  const page =
    tab === "likes"
      ? await fetchLikedPage(options, cursor)
      : await fetchBookmarkedPage(tab, options, cursor);
  return {
    items: page.posts,
    nextCursor: page.nextCursor,
    unavailableBluesky: page.unavailableBluesky,
    unavailableMastodon: page.unavailableMastodon,
  };
}

export function BookmarksScreen() {
  const router = useRouter();
  const { theme, isDark } = useAppTheme();
  const chip = chip3d(isDark);
  const { width } = useWindowDimensions();
  const { user, isPending } = useSessionContext();
  const insets = useSafeAreaInsets();
  const [tab, setTab] = useState<BookmarkTab>("posts");
  const [dockHeight, setDockHeight] = useState(56);
  const [loadingMoreKeys, setLoadingMoreKeys] = useState<Set<string>>(
    () => new Set()
  );

  const [menu, setMenu] = useState<{
    anchor: MenuAnchor;
    post: FeedPost;
  } | null>(null);
  const [sharePost, setSharePost] = useState<FeedPost | null>(null);
  const reportPosts = useVisiblePosts(user?.id);
  const onVisibleBookmarks = useCallback(
    ({
      viewableItems,
    }: {
      viewableItems: { item: BookmarkItem; isViewable: boolean }[];
    }) => {
      reportPosts(
        viewableItems.flatMap(({ item, isViewable }) =>
          isViewable &&
          !("matureCommunity" in item) &&
          !isWorldStory(item) &&
          !item.external &&
          !item.isGust
            ? [item.id]
            : []
        )
      );
    },
    [reportPosts]
  );
  const listRef = useRef<FlatList<BookmarkItem>>(null);
  const scrollOffsets = useRef(new Map<BookmarkTab, number>());
  const pendingPages = useRef(new Set<string>());
  const lemmyViewer = useLemmyViewer();
  const scope = tab === "lemmy" ? `:${lemmyViewer.scope}` : "";
  const key = user ? `${getApiBaseUrl()}:${user.id}:${tab}${scope}` : null;
  const loadingMore = key !== null && loadingMoreKeys.has(key);
  const loader = useCallback(() => loadPage(tab), [tab]);
  const resource = useCachedResource(cache, key, loader);
  const [snapshot, setSnapshot] = useState<{
    viewer: string;
    counts: BookmarkCounts;
  } | null>(null);
  const userId = user?.id;
  const counts =
    snapshot && snapshot.viewer === userId ? snapshot.counts : null;
  const total = counts
    ? counts.postCount + counts.gustCount + counts.hnCount + counts.lemmyCount
    : null;
  // Live tab badges (web useBookmarkCount): re-read on entry, on every tab
  // switch, and whenever a row leaves a list, so an unbookmark is reflected.
  const [countsRevision, setCountsRevision] = useState(0);
  const { reload } = resource;
  useEffect(() => {
    if (tab === "lemmy" && key) {
      return () => cache.markStale(key);
    }
  }, [key, tab]);
  const remote = useExternalFollowRevision(
    (state) => state.remote[userId ?? "guest"] ?? 0
  );
  useEffect(() => {
    if (remote > 0 && (tab === "posts" || tab === "gusts")) {
      void reload();
    }
  }, [remote, reload, tab]);
  const unavailable = unavailablePostDetails(resource.data ?? undefined);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const noticeKey = `${key}:${unavailable?.message}`;
  const [retrying, setRetrying] = useState(false);

  useEffect(
    () =>
      onBookmarkChange(({ viewer, postId, saved, bookmarkId }) => {
        if (userId !== viewer) {
          return;
        }
        setCountsRevision((value) => value + 1);
        if (postId.startsWith("lemmy:")) {
          if (key && tab === "lemmy") {
            const page = cache.read(key).data;
            if (!saved && page) {
              cache.setData(key, {
                ...page,
                items: page.items.filter((item) => item.id !== bookmarkId),
              });
            } else {
              void reload();
            }
          }
          return;
        }
        if (tab === "posts" || tab === "gusts") {
          void reload();
        }
      }),
    [userId, reload, tab, key]
  );
  useEffect(() => {
    if (!userId) {
      return;
    }
    let active = true;
    void (async () => {
      try {
        const next = await fetchBookmarkCounts({
          apiBase: getApiBaseUrl(),
          cookie: await authClient.getCookie(),
        });
        if (active) {
          setSnapshot({ viewer: userId, counts: next });
        }
      } catch {
        // Badges are decoration; the lists still load without them.
      }
    })();
    return () => {
      active = false;
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- tab and countsRevision are deliberate re-read triggers for the badges
  }, [userId, tab, countsRevision, remote]);
  useEffect(() => {
    if (!isPending && !user) {
      router.replace("/(auth)/login");
    }
  }, [isPending, router, user]);
  useEffect(() => {
    listRef.current?.scrollToOffset({
      animated: false,
      offset: scrollOffsets.current.get(tab) ?? 0,
    });
  }, [tab]);
  const navigateTab = useCallback(
    (direction: -1 | 1) =>
      setTab((current) => swipeTab(TAB_ORDER, current, direction)),
    []
  );
  const swipe = useTabSwipe(navigateTab, SIDEBAR_SWIPE_EDGE);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const closeSidebar = () => setSidebarOpen(false);
  useSidebarBack(sidebarOpen, closeSidebar);
  const updateRows = useCallback(
    (id: string, changes?: Partial<FeedPost>) => {
      if (!user) {
        return;
      }
      for (const value of TAB_ORDER) {
        const cacheKey = `${getApiBaseUrl()}:${user.id}:${value}`;
        const page = cache.read(cacheKey).data;
        if (page) {
          cache.setData(cacheKey, {
            ...page,
            items: page.items.flatMap((item) => {
              if (
                "matureCommunity" in item ||
                isWorldStory(item) ||
                item.id !== id
              ) {
                return [item];
              }
              return changes ? [{ ...item, ...changes }] : [];
            }),
          });
        }
      }
      if (!changes) {
        setCountsRevision((value) => value + 1);
      }
    },
    [user]
  );
  const overflow = usePostOverflow({
    onDeleted: (id) => updateRows(id),
    onHide: (post) => updateRows(post.id),
    onModerated: (id, next) => updateRows(id, next),
    onTagsSaved: () => {
      void resource.reload();
    },
    viewerId: user?.id ?? null,
  });
  const more = useCallback(
    (post: FeedPost, anchor: MenuAnchor) => setMenu({ anchor, post }),
    []
  );
  const removeStory = async (story: SavedStory) => {
    if (!key) {
      return;
    }
    const ok = await setWorldBookmark(story, false, {
      apiBase: getApiBaseUrl(),
      cookie: await authClient.getCookie(),
    }).catch(() => false);
    const page = cache.read(key).data;
    if (ok && user) {
      bookmarkChanged(user.id, `world:${story.id}`, false);
    }
    if (ok && page) {
      cache.setData(key, {
        ...page,
        items: page.items.filter((item) => item.id !== story.id),
      });
    }
    if (!ok) {
      toast({
        description: "Try again.",
        title: "Couldn't remove bookmark",
        variant: "destructive",
      });
    }
  };
  // Recheck saved federated posts before showing a previously cached page.
  const visiblePage = tab === "lemmy" && resource.stale ? null : resource.data;
  const loadMore = async () => {
    const cursor = visiblePage?.nextCursor;
    if (!key || !cursor || pendingPages.current.has(key)) {
      return;
    }
    const requestKey = key;
    pendingPages.current.add(requestKey);
    setLoadingMoreKeys((current) => new Set(current).add(requestKey));
    try {
      const next = await loadPage(tab, cursor);
      const current = cache.read(requestKey).data;
      if (current) {
        const seen = new Set(current.items.map((item) => item.id));
        cache.setData(requestKey, {
          ...current,
          items: [
            ...current.items,
            ...next.items.filter((item) => !seen.has(item.id)),
          ],
          nextCursor: next.nextCursor,
        });
      }
    } catch {
      toast({
        description: "Scroll again to retry.",
        title: "Couldn't load more bookmarks",
      });
    }
    pendingPages.current.delete(requestKey);
    setLoadingMoreKeys(
      (current) => new Set([...current].filter((value) => value !== requestKey))
    );
  };
  let empty: React.ReactNode;
  if (isPending || (visiblePage === null && !resource.error)) {
    empty = tab === "world" ? <HnFeedSkeleton /> : <FeedSkeleton />;
  } else if (resource.error) {
    empty = (
      <View style={styles.empty}>
        <Text style={[styles.errorText, { color: theme.errorBannerText }]}>
          {BOOKMARK_TAB_COPY[tab].error}
        </Text>
        <SettingsButton
          label="Try again"
          tone="gray"
          onPress={() => {
            void resource.reload();
          }}
        />
      </View>
    );
  } else {
    const copy = BOOKMARK_TAB_COPY[tab];
    let art: React.ReactNode = (
      <Image
        source={noBookmarksImage}
        contentFit="contain"
        style={{ height: 160, width: 240 }}
      />
    );
    if (!copy.illustrated) {
      const Glyph = tab === "likes" ? Radio : Clapperboard;
      art = <Glyph color={theme.dividerText} opacity={0.6} size={24} />;
    }
    empty = (
      <View style={[styles.empty, !copy.illustrated && styles.emptyTight]}>
        {art}
        <Text style={[styles.emptyTitle, { color: theme.inputText }]}>
          {copy.title}
        </Text>
        <Text style={[styles.emptyCopy, { color: theme.dividerText }]}>
          {copy.description}
        </Text>
      </View>
    );
  }
  const renderRow = ({ item }: { item: BookmarkItem }) => {
    let content: React.ReactNode;
    if ("matureCommunity" in item) {
      const mature = Boolean(item.matureCommunity || item.post?.nsfw);
      if (!item.post || (mature && !lemmyViewer.explicit)) {
        return (
          <View className="flex-row items-center gap-3 p-4">
            <Text
              className="font-sofiaProSoft flex-1 text-sm"
              style={{ color: theme.dividerText }}
            >
              This Lemmy post is unavailable.
            </Text>
            <LemmyBookmarkButton unavailableId={item.id} />
          </View>
        );
      }
      return (
        <LemmyMatureNotice key={lemmyViewer.scope} mature={mature}>
          <LemmyPostCard
            post={item.post}
            matureCommunity={item.matureCommunity}
          />
        </LemmyMatureNotice>
      );
    }
    if (isWorldStory(item)) {
      return (
        <WorldCard
          story={item}
          now={resource.fetchedAt}
          saved
          onSave={() => removeStory(item)}
        />
      );
    } else if (item.external) {
      content = <BlueskyPostCard post={item.external} onShare={setSharePost} />;
    } else if (item.isGust) {
      content = <GustRowCard post={item} />;
    } else {
      content = (
        <EddieScroll value={listRef}>
          <PostCard
            post={item}
            viewerId={user?.id}
            hasThreadChild={false}
            hasThreadParent={false}
            onMore={more}
            onShare={setSharePost}
          />
        </EddieScroll>
      );
    }
    return (
      <View
        style={{
          borderBottomColor: theme.cardBorder,
          borderBottomWidth: StyleSheet.hairlineWidth,
        }}
      >
        {content}
      </View>
    );
  };
  return (
    <SidebarReveal
      side="right"
      open={sidebarOpen}
      onOpenChange={setSidebarOpen}
      sidebar={
        <BookmarksSidebar
          activeTab={tab}
          counts={counts}
          onClose={closeSidebar}
          onSelect={setTab}
        />
      }
    >
      <View style={[styles.root, { backgroundColor: theme.containerBg }]}>
        <View style={{ paddingTop: insets.top }}>
          <View className="flex-row items-center justify-between gap-2 px-4 py-2">
            <View className="min-w-10 flex-1 items-start">
              <IconButton3D
                accessibilityLabel="Back"
                size={40}
                iconSize={20}
                icon={ArrowLeft}
                onPress={() =>
                  router.canGoBack() ? router.back() : router.replace("/")
                }
              />
            </View>
            <View className="shrink flex-row items-center justify-center gap-2">
              <Bookmark
                color="#f97316"
                fill="#f97316"
                size={20}
                accessible={false}
              />
              <Text
                accessibilityRole="header"
                numberOfLines={1}
                style={{
                  fontFamily: "SofiaProBold",
                  fontSize: 20,
                  flexShrink: 1,
                  color: theme.inputText,
                }}
              >
                Bookmarks
              </Text>
              {total === null || width < 360 ? null : (
                <View
                  accessibilityLabel={`${total} bookmarks in total`}
                  style={[
                    styles.badge,
                    {
                      backgroundColor: chip.background,
                      borderColor: chip.border,
                      boxShadow: chip.shadows,
                    },
                  ]}
                >
                  <Text style={[styles.badgeText, { color: theme.inputText }]}>
                    {total.toLocaleString()}
                  </Text>
                </View>
              )}
            </View>
            <View className="min-w-[88px] flex-1 flex-row items-center justify-end gap-2">
              <IconButton3D
                accessibilityLabel="Search asocialmedia"
                size={40}
                iconSize={20}
                icon={Search}
                onPress={() => useSearchStore.getState().open()}
              />
              <SidebarButton
                accessibilityLabel="Bookmark stats and history"
                size={40}
                onPress={() => setSidebarOpen(true)}
              />
            </View>
          </View>
        </View>
        <FeedTabs
          scrollable
          active={tab}
          tabs={TABS}
          onChange={setTab}
          alignment="center"
          renderLabel={(definition, selected) => {
            const count = bookmarkTabCount(definition.value, counts);
            return (
              <View style={styles.tabLabel}>
                <Text
                  numberOfLines={1}
                  style={[
                    styles.tabText,
                    {
                      color: selected ? theme.inputText : theme.dividerText,
                    },
                  ]}
                >
                  {definition.label}
                </Text>
                {count > 0 ? (
                  <View
                    accessibilityLabel={`${count} bookmarked`}
                    style={[
                      styles.badge,
                      {
                        backgroundColor: chip.background,
                        borderColor: chip.border,
                        boxShadow: chip.shadows,
                      },
                    ]}
                  >
                    <Text
                      style={[styles.badgeText, { color: theme.dividerText }]}
                    >
                      {count > 99 ? "99+" : count}
                    </Text>
                  </View>
                ) : null}
              </View>
            );
          }}
        />
        <GestureDetector gesture={swipe}>
          <View style={styles.root}>
            <FlatList
              keyboardShouldPersistTaps="handled"
              viewabilityConfig={POST_VIEWABILITY}
              onViewableItemsChanged={onVisibleBookmarks}
              showsHorizontalScrollIndicator={false}
              ref={listRef}
              onScroll={(event) =>
                scrollOffsets.current.set(
                  tab,
                  event.nativeEvent.contentOffset.y
                )
              }
              scrollEventThrottle={16}
              {...LIST_VIRTUALIZATION_PROPS}
              data={visiblePage?.items ?? []}
              keyExtractor={(item) =>
                `${isWorldStory(item) ? "hn" : "post"}-${item.id}`
              }
              contentContainerStyle={{
                paddingBottom: dockHeight + insets.bottom + 24,
              }}
              ListHeaderComponent={
                unavailable && dismissed !== noticeKey ? (
                  <UnavailablePosts
                    notice={unavailable}
                    retrying={retrying}
                    onDismiss={() => setDismissed(noticeKey)}
                    onRetry={() => {
                      setRetrying(true);
                      void reload().finally(() => setRetrying(false));
                    }}
                  />
                ) : undefined
              }
              ListEmptyComponent={
                unavailable ? undefined : (empty ?? undefined)
              }
              ListFooterComponent={
                loadingMore ? <FeedSkeletonCard /> : undefined
              }
              showsVerticalScrollIndicator={SHOWS_SCROLL_INDICATOR}
              onEndReached={() => {
                void loadMore();
              }}
              onEndReachedThreshold={0.5}
              renderItem={renderRow}
            />
          </View>
        </GestureDetector>
        <MobileBottomNav onHeightChange={setDockHeight} />
        <ShareSheet
          post={sharePost}
          onClose={() => setSharePost(null)}
          title="Share post"
          description="Share this post with your network"
        />
        <MoreMenu
          anchor={menu?.anchor ?? null}
          entries={
            menu
              ? overflow.entriesFor(menu.post, {
                  showCaptions: false,
                  showingAlt: false,
                })
              : []
          }
          onAction={(action) => {
            if (menu) {
              overflow.onAction(action, menu.post);
            }
            setMenu(null);
          }}
          onClose={() => setMenu(null)}
        />
        {overflow.dialogs}
      </View>
    </SidebarReveal>
  );
}
const styles = StyleSheet.create({
  // Web's h-5 w-5 rounded-full border text-[10px] font-semibold tabular-nums.
  badge: {
    alignItems: "center",
    borderRadius: 9999,
    borderWidth: StyleSheet.hairlineWidth,
    height: 20,
    justifyContent: "center",
    minWidth: 20,
    paddingHorizontal: 4,
  },
  badgeText: {
    fontFamily: "SofiaProBold",
    fontSize: 10,
    fontVariant: ["tabular-nums"],
  },
  empty: { alignItems: "center", gap: 12, padding: 16, paddingVertical: 64 },
  emptyCopy: { fontFamily: "SofiaProReg", fontSize: 14, textAlign: "center" },
  emptyTight: { gap: 6 },
  emptyTitle: { fontFamily: "SofiaProMed", fontSize: 16, textAlign: "center" },
  errorText: { fontFamily: "SofiaProReg", fontSize: 15, textAlign: "center" },
  root: { flex: 1 },
  tabLabel: { alignItems: "center", flexDirection: "row", gap: 6 },
  tabText: { fontFamily: "SofiaProMed", fontSize: 14 },
});

onBookmarkChange(({ viewer, postId, saved }) => {
  if (postId.startsWith("lemmy:")) {
    return;
  }
  if (postId.startsWith("world:")) {
    cache.markStale(`${getApiBaseUrl()}:${viewer}:world`);
    return;
  }
  for (const type of ["posts", "gusts"]) {
    const key = `${getApiBaseUrl()}:${viewer}:${type}`;
    const page = cache.read(key).data;
    if (!page) {
      continue;
    }
    if (!saved) {
      cache.setData(key, {
        ...page,
        items: page.items.filter((item) => item.id !== postId),
      });
    }
    cache.markStale(key);
  }
});
registerViewerCache(() => {
  cache.clear();
});
