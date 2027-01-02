import { filterLemmyDirectory } from "@asm/protocols/contracts";
import { Image } from "expo-image";
import { useIsFocused, useLocalSearchParams, useRouter } from "expo-router";
import { LayoutGrid, Plus, Search, X } from "lucide-react-native";
import { useCallback, useEffect, useState } from "react";
import {
  Animated,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import { GestureDetector } from "react-native-gesture-handler";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import noSearchImage from "@/assets/images/nosearch.png";
import zephImage from "@/assets/images/zeph.png";
import { usePullToRefresh } from "@/components/feedback/use-pull-to-refresh";
import { DialogPanel } from "@/components/surface/dialog-panel";
import { Gradient3D } from "@/components/surface/gradient-3d";
import { navigationPill } from "@/components/surface/navigation-pill";
import { premiumInput } from "@/components/surface/recipes";
import {
  SidebarHorizontalScroll,
  SidebarReveal,
} from "@/components/surface/sidebar-reveal";
import { authClient } from "@/features/auth/lib/auth-client";
import { useSessionContext } from "@/features/auth/state/session";
import { CommunitySidebarPlaceholder } from "@/features/communities/components/community-sidebar-placeholder";
import {
  HEADER_BAR_HEIGHT,
  resetHeaderScroll,
  subscribeHeaderVisibility,
} from "@/features/feed/lib/header-visibility";
import { useHeaderDrag } from "@/features/feed/lib/use-header-drag";
import { GuestAuthBar } from "@/features/home/components/guest-auth-bar";
import { MobileBottomNav } from "@/features/home/components/mobile-bottom-nav";
import {
  headerSlide,
  MobileHeader,
} from "@/features/home/components/mobile-header";
import { fetchCommunityChatInbox } from "@/features/messages/lib/client";
import { useProtocolPages } from "@/features/network/state/use-protocol-pages";
import { SettingsButton } from "@/features/settings/components/settings-ui";
import { bottomDockPadding } from "@/lib/layout/bottom-dock-layout";
import { LIST_VIRTUALIZATION_PROPS } from "@/lib/layout/list-virtualization";
import { SHOWS_SCROLL_INDICATOR } from "@/lib/layout/scroll-indicator";
import { getApiBaseUrl } from "@/lib/network/api-env";
import { useReconnect } from "@/lib/offline/use-reconnect";
import { useAppTheme } from "@/theme";

import {
  COMMUNITY_DISCOVERY_CATEGORIES,
  fetchCommunitiesPage,
  fetchCommunityPosts,
  fetchCreationQuota,
} from "../lib/communities-api";
import type {
  CommunityCategory,
  CommunityData,
  CommunityPage,
  CommunityCreationQuota,
} from "../lib/communities-api";
import {
  communityDiscoveryRows,
  withUnreadChatSlugs,
  COMMUNITY_SEARCH_ROW_INDEX,
  COMMUNITY_PAGE_GUTTER,
} from "../lib/community-discovery";
import type {
  CommunityDiscoveryRow,
  CommunitySource,
} from "../lib/community-discovery";
import { COMMUNITY_HIDE_AFTER } from "../lib/community-header-identity";
import {
  communityFeedCacheKey,
  communityPageCache,
} from "../lib/community-page-cache";
import { communityRouteSelection } from "../lib/community-section-links";
import { useLemmy } from "../state/use-lemmy";
import { CommunityCard } from "./community-card";
import { CommunityCreateDialog } from "./community-create-dialog";
import { CommunityCreationGate } from "./community-creation-gate";
import { useCommunityDirectoryStats } from "./community-directory-stats";
import { CommunityRail } from "./community-rail";
import { LemmyCommunityCard } from "./lemmy-community-card";
import { LemmyDirectoryNotice } from "./lemmy-directory-notice";

function number(value: number): string {
  if (value >= 1_000_000) {
    return `${(value / 1_000_000).toFixed(value >= 10_000_000 ? 0 : 1).replace(".0", "")}M`;
  }
  if (value >= 1000) {
    return `${(value / 1000).toFixed(value >= 10_000 ? 0 : 1).replace(".0", "")}k`;
  }
  return value.toLocaleString();
}

const SOURCE_DESCRIPTIONS = {
  all: "Discover groups on ASM and Lemmy",
  asm: "Discover communities on ASM",
  lemmy: "Public communities across the fediverse",
};

export function CommunitiesScreen() {
  const router = useRouter();
  const { width, fontScale } = useWindowDimensions();
  const wide = width / fontScale >= 704;
  const params = useLocalSearchParams<{
    search?: string | string[];
    create?: string;
  }>();
  const { isPending, user } = useSessionContext();
  const insets = useSafeAreaInsets();
  const { isDark, theme } = useAppTheme();

  const initialSearch = Array.isArray(params.search)
    ? params.search[0]
    : params.search;
  const [search, setSearch] = useState(initialSearch ?? "");
  const [deferredSearch, setDeferredSearch] = useState(search.trim());
  useEffect(() => {
    const timer = setTimeout(() => setDeferredSearch(search.trim()), 300);
    return () => clearTimeout(timer);
  }, [search]);
  const focused = useIsFocused();
  const [headerHidden, setHeaderHidden] = useState(false);
  useEffect(() => subscribeHeaderVisibility(setHeaderHidden), []);
  useEffect(() => {
    if (focused) {
      resetHeaderScroll();
    }
  }, [focused]);
  const followUp = headerSlide.interpolate({
    inputRange: [0, 1],
    outputRange: [0, -HEADER_BAR_HEIGHT],
  });
  const [source, setSource] = useState<CommunitySource>("all");
  const showNative = source !== "lemmy";
  const showLemmy = source !== "asm";
  const directory = useLemmy({ kind: "directory" }, showLemmy);
  const federated =
    directory.data && "communities" in directory.data ? directory.data : null;
  const [category, setCategory] = useState<CommunityCategory>("all");
  const matches = filterLemmyDirectory(
    federated?.communities ?? [],
    category,
    deferredSearch
  );
  const viewerId = user?.id;
  const native = useProtocolPages<CommunityPage, string>(
    `community-directory:${JSON.stringify([directory.scope, category, deferredSearch])}`,
    async (cursor) => {
      const cookie = viewerId ? await authClient.getCookie() : "";
      const result = await fetchCommunitiesPage(
        { category, cursor, query: deferredSearch },
        { apiBase: getApiBaseUrl(), cookie }
      );
      return { items: [result], cursor: result.nextCursor };
    },
    showNative && !isPending,
    // Keep the unfiltered page for immediate return, refreshing membership
    // and visit history in the background. Discard search terms on unmount.
    { staleMs: 0, retainMs: deferredSearch ? 0 : 300_000 }
  );
  const [firstPage] = native.items;
  const nativeReady = Boolean(firstPage) || !showNative;
  const handleEndReached = native.fetchNext;
  const page = firstPage
    ? {
        ...firstPage,
        auras: Object.fromEntries(
          native.items.flatMap((item) => Object.entries(item.auras))
        ),
        nextCursor: native.items.at(-1)?.nextCursor ?? null,
      }
    : null;
  const communities = [
    ...new Map(
      native.items.flatMap((item) =>
        item.communities.map((value) => [value.id, value] as const)
      )
    ).values(),
  ];
  const [refreshing, setRefreshing] = useState(false);
  const [dockHeight, setDockHeight] = useState(56);
  const [guestBarHeight, setGuestBarHeight] = useState(72);
  const showGuestBar = !isPending && !user;
  const [createOpen, setCreateOpen] = useState(false);
  useEffect(() => {
    if (params.create === "1" && !isPending) {
      router.setParams({ create: undefined });
      if (user) {
        // oxlint-disable-next-line react/set-state-in-effect -- Consume a navigation command on the existing directory screen.
        setCreateOpen(true);
      } else {
        router.push("/(auth)/login");
      }
    }
  }, [params.create, isPending, user, router]);
  const [quotaResult, setQuotaResult] = useState<{
    userId: string;
    value: CommunityCreationQuota | null;
  } | null>(null);
  const quota = quotaResult?.userId === viewerId ? quotaResult?.value : null;
  // Unread community-chat activity for the joined rail, from the same inbox
  // web's rails read. Best effort: the rail renders without it on failure.
  // Scoped by viewerId so signing out never retains a previous viewer's marks.
  const [unreadResult, setUnreadResult] = useState<{
    slugs: ReadonlySet<string>;
    userId: string;
  } | null>(null);
  const unreadSlugs =
    unreadResult && unreadResult.userId === viewerId
      ? unreadResult.slugs
      : new Set<string>();

  useEffect(() => {
    let active = true;
    void (async () => {
      if (!viewerId || !nativeReady) {
        return;
      }
      try {
        const inbox = await fetchCommunityChatInbox({
          apiBase: getApiBaseUrl(),
          cookie: await authClient.getCookie(),
        });
        if (active) {
          setUnreadResult({
            slugs: new Set(
              inbox.communities
                .filter((entry) => entry.hasUnread)
                .map((entry) => entry.community.slug)
            ),
            userId: viewerId,
          });
        }
      } catch {
        // The joined rail renders without unread marks when this fails.
      }
    })();
    return () => {
      active = false;
    };
  }, [nativeReady, viewerId]);

  useEffect(() => {
    let active = true;
    void (async () => {
      if (!viewerId || !nativeReady) {
        return;
      }
      try {
        const result = await fetchCreationQuota({
          apiBase: getApiBaseUrl(),
          cookie: await authClient.getCookie(),
        });
        if (active) {
          setQuotaResult({ userId: viewerId, value: result });
        }
      } catch {
        // The server checks eligibility again when the community is submitted.
      }
    })();
    return () => {
      active = false;
    };
  }, [nativeReady, viewerId]);

  const refreshAll = async () => {
    const tasks: Promise<unknown>[] = [];
    if (showLemmy) {
      tasks.push(directory.refetch());
    }
    if (showNative) {
      tasks.push(native.refresh());
    }
    await Promise.all(tasks);
  };
  useReconnect(refreshAll);
  const refresh = async () => {
    setRefreshing(true);
    await refreshAll().finally(() => setRefreshing(false));
  };

  const headerDrag = useHeaderDrag(focused, COMMUNITY_HIDE_AFTER);
  const pull = usePullToRefresh({
    offsetTop: HEADER_BAR_HEIGHT,
    failed: Boolean(
      (showNative && native.error) || (showLemmy && directory.error)
    ),
    onRefresh: refresh,
    refreshing,
    updatedMessage: "Communities updated",
  });

  const openCommunity = useCallback(
    (community: CommunityData) => {
      if (community.type === "PUBLIC" && !community.mature) {
        const apiBase = getApiBaseUrl();
        const filters = communityRouteSelection({});
        const key = communityFeedCacheKey(
          apiBase,
          viewerId,
          community.slug,
          filters
        );
        void communityPageCache
          .load(key, async () =>
            fetchCommunityPosts(
              community.slug,
              null,
              { apiBase, cookie: viewerId ? await authClient.getCookie() : "" },
              filters.sort,
              filters
            )
          )
          .catch(() => {
            // The destination handles errors and foreground retry.
          });
      }
      router.push({ params: { slug: community.slug }, pathname: "/a/[slug]" });
    },
    [router, viewerId]
  );

  const handleCreate = () => {
    if (!user) {
      router.push("/(auth)/login");
      return;
    }
    setCreateOpen(true);
  };
  const closeCreate = () => {
    setCreateOpen(false);
  };

  const showRails = !deferredSearch && category === "all";
  const activeLabel =
    COMMUNITY_DISCOVERY_CATEGORIES.find((item) => item.key === category)
      ?.label ?? "All";
  let browseHeading = category === "all" ? "All communities" : activeLabel;
  if (deferredSearch) {
    browseHeading = `Results for “${deferredSearch}”`;
  }
  const rows = withUnreadChatSlugs(
    communityDiscoveryRows({
      communities,
      page,
      showRails,
      source,
      federated: matches,
    }),
    unreadSlugs
  );
  const [searchFocused, setSearchFocused] = useState(false);
  const input = premiumInput(isDark, searchFocused);
  const pill = navigationPill(isDark);
  const counts = page?.counts ?? {};
  const loading =
    (showNative && !page && (isPending || native.loading)) ||
    (showLemmy && !federated && directory.loading);
  const lemmyFailed = showLemmy && (directory.error || directory.data === null);

  function categoryCount(key: string) {
    if (loading) {
      return "—";
    }
    if (showNative && !page && (!showLemmy || !federated)) {
      return "—";
    }
    if (showLemmy && !federated && (!showNative || !page)) {
      return "—";
    }
    const local = showNative ? (counts[key] ?? 0) : 0;
    const remote =
      showLemmy && federated
        ? filterLemmyDirectory(federated.communities, key, "").length
        : 0;
    return number(local + remote);
  }

  function empty() {
    if (loading) {
      return <CommunityLoadingState />;
    }
    if (showNative) {
      return (
        <CommunityEmptyState
          activeLabel={activeLabel}
          failed={Boolean(native.error)}
          onRetry={() => {
            void refresh();
          }}
          searching={Boolean(deferredSearch)}
        />
      );
    }
    return lemmyFailed ? null : (
      <Text
        className="font-sofiaProSoft p-8 text-center"
        style={{ color: theme.dividerText }}
      >
        No Lemmy communities match these filters.
      </Text>
    );
  }

  const stats = useCommunityDirectoryStats({
    viewer: viewerId,
    scope: directory.scope,
    directory: showLemmy ? (federated?.communities ?? []) : [],
    showNative,
    auras: page?.auras,
    sidebar: showNative ? page?.sidebar : undefined,
    onCategory: setCategory,
    source,
    onSourceChange: setSource,
  });
  const hero = (
    <View style={[styles.heroContent, wide && styles.wideHero]}>
      <View
        className="flex-row items-center gap-2.5"
        style={wide ? { flex: 1 } : undefined}
      >
        {showNative ? (
          <Image
            contentFit="contain"
            source={zephImage}
            style={styles.heroMark}
          />
        ) : null}
        <View className="min-w-0 flex-1">
          <Text
            accessibilityRole="header"
            style={[styles.heroTitle, { color: theme.inputText }]}
          >
            {showNative ? "Communities" : "Explore Lemmy"}
          </Text>
          <Text
            className="font-sofiaProSoft text-sm"
            style={{ color: theme.dividerText }}
          >
            {SOURCE_DESCRIPTIONS[source]}
          </Text>
        </View>
        {stats.button}
      </View>
      {showNative ? (
        <View style={wide ? { width: 316 } : undefined}>
          {quota && !quota.canCreate ? (
            <CommunityCreationGate quota={quota} />
          ) : (
            <SettingsButton
              block
              leadingIcon={Plus}
              label="Create community"
              onPress={handleCreate}
            />
          )}
        </View>
      ) : null}
    </View>
  );
  const searchBand = (
    <View style={[styles.searchBand, { backgroundColor: theme.backgroundAlt }]}>
      <View
        style={[
          styles.search,
          { backgroundColor: input.background, boxShadow: input.shadows },
        ]}
      >
        <Search color={theme.dividerText} size={16} />
        <TextInput
          accessibilityLabel="Search communities"
          autoCapitalize="none"
          autoCorrect={false}
          onChangeText={setSearch}
          placeholder="Search communities"
          onFocus={() => setSearchFocused(true)}
          onBlur={() => setSearchFocused(false)}
          placeholderTextColor={input.placeholder}
          style={[styles.searchInput, { color: input.text }]}
          value={search}
        />
        {search ? (
          <Pressable
            accessibilityLabel="Clear search"
            accessibilityRole="button"
            hitSlop={6}
            onPress={() => setSearch("")}
          >
            <X color={theme.dividerText} size={16} />
          </Pressable>
        ) : null}
      </View>
    </View>
  );
  const browse = (
    <View>
      <View style={styles.browseHeading}>
        <LayoutGrid color="#f97316" fill="#f97316" size={20} />
        <Text style={[styles.browseTitle, { color: theme.inputText }]}>
          {browseHeading}
        </Text>
      </View>
      <View style={styles.browseCountRow}>
        <Text style={[styles.countStrong, { color: theme.inputText }]}>
          {showNative && page ? `${number(page?.total ?? 0)} ASM` : ""}
          {showNative && page && federated ? " · " : ""}
          {federated ? `${number(matches.length)} Lemmy` : ""}
        </Text>
        {loading || search.trim() !== deferredSearch ? (
          <Text style={[styles.refreshLabel, { color: theme.dividerText }]}>
            Refreshing…
          </Text>
        ) : null}
      </View>
      {showNative &&
      Boolean(native.error) &&
      communities.length === 0 &&
      matches.length > 0 ? (
        <View className="mb-4 flex-row items-center gap-3 px-8">
          <Text
            className="font-sofiaProSoft flex-1 text-sm"
            style={{ color: theme.dividerText }}
          >
            ASM communities couldn’t load.
          </Text>
          <SettingsButton
            label="Retry"
            size="sm"
            tone="gray"
            onPress={() => {
              void refresh();
            }}
          />
        </View>
      ) : null}
      {lemmyFailed || federated?.partial ? (
        <LemmyDirectoryNotice
          hasMatches={matches.length > 0}
          loading={directory.loading}
          unavailable={Boolean(lemmyFailed)}
          onRetry={() => {
            void directory.refetch();
          }}
        />
      ) : null}
    </View>
  );

  const renderRow = ({ item }: { item: CommunityDiscoveryRow }) => {
    if (item.kind === "hero") {
      return hero;
    }
    if (item.kind === "search") {
      return searchBand;
    }
    if (item.kind === "browse") {
      return browse;
    }
    if (item.kind === "state") {
      return empty();
    }
    if (item.kind === "lemmy") {
      return (
        <View style={styles.cardWrap}>
          <LemmyCommunityCard community={item.community} />
        </View>
      );
    }
    if (item.kind === "rail" || item.kind === "lemmy-rail") {
      return (
        <View style={styles.rail}>
          {item.kind === "lemmy-rail" ? (
            <CommunityRail
              communities={item.communities}
              icon={item.icon}
              title={item.title}
              renderCard={(community, cardWidth) => (
                <LemmyCommunityCard community={community} width={cardWidth} />
              )}
            />
          ) : (
            <CommunityRail
              communities={item.communities}
              icon={item.icon}
              title={item.title}
              renderCard={(community, cardWidth) => (
                <CommunityCard
                  aura={page?.auras[community.id] ?? 0}
                  community={community}
                  hasUnread={item.unreadSlugs?.has(community.slug) ?? false}
                  onPress={() => openCommunity(community)}
                  width={cardWidth}
                />
              )}
            />
          )}
        </View>
      );
    }
    return (
      <View style={styles.cardWrap}>
        <CommunityCard
          aura={page?.auras[item.community.id] ?? 0}
          community={item.community}
          onPress={() => openCommunity(item.community)}
        />
      </View>
    );
  };

  const directoryFooter = (() => {
    if (showNative && native.loadingMore) {
      return <CommunityLoadingState count={1} />;
    }
    if (showNative && Boolean(native.error) && communities.length > 0) {
      return (
        <View className="mb-4 flex-row items-center gap-3 px-4 py-4">
          <Text
            accessibilityRole="alert"
            className="font-sofiaProSoft flex-1 text-sm"
            style={{ color: theme.dividerText }}
          >
            Couldn’t load more ASM communities.
          </Text>
          <SettingsButton
            label="Retry"
            size="sm"
            tone="gray"
            onPress={() => {
              void refresh();
            }}
          />
        </View>
      );
    }
  })();
  const directoryPage = (
    <View style={[styles.root, { backgroundColor: theme.backgroundAlt }]}>
      <MobileHeader
        user={user ? { ...user, username: user.username ?? user.name } : null}
      />
      <Animated.View
        style={[
          { zIndex: 4, backgroundColor: theme.backgroundAlt },
          {
            marginBottom: -HEADER_BAR_HEIGHT,
            transform: [{ translateY: followUp }],
          },
        ]}
      >
        <View
          className="border-b"
          style={{ borderBottomColor: theme.cardBorder }}
        >
          <SidebarHorizontalScroll>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{
                paddingHorizontal: 16,
                paddingVertical: 6,
                gap: 6,
              }}
            >
              {COMMUNITY_DISCOVERY_CATEGORIES.map(({ key, label }) => {
                const selected = category === key;
                const count = categoryCount(key);
                return (
                  <Pressable
                    key={key}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    accessibilityLabel={`${label}, ${count}`}
                    hitSlop={4}
                    className="min-h-9 flex-row items-center gap-1.5 px-3.5"
                    onPress={() => setCategory(key)}
                  >
                    {({ pressed }) => (
                      <>
                        {selected || pressed ? (
                          <Gradient3D
                            radius={8}
                            colors={pill.tint}
                            shadows={pill.shadows}
                            style={StyleSheet.absoluteFill}
                          />
                        ) : null}
                        <Text
                          className={
                            selected
                              ? "font-sofiaProSoftBold text-sm"
                              : "font-sofiaProSoftMed text-sm"
                          }
                          style={{
                            color: selected ? pill.color : theme.dividerText,
                          }}
                        >
                          {label}
                        </Text>
                        <Text
                          style={[
                            styles.categoryCount,
                            {
                              color: selected ? pill.color : theme.dividerText,
                              opacity: 0.75,
                            },
                          ]}
                        >
                          {count}
                        </Text>
                      </>
                    )}
                  </Pressable>
                );
              })}
            </ScrollView>
          </SidebarHorizontalScroll>
        </View>
      </Animated.View>
      <GestureDetector gesture={pull.gesture}>
        <View style={styles.listWrap}>
          <View style={{ flex: 1 }}>
            <GestureDetector gesture={pull.nativeScrollGesture}>
              <Animated.FlatList
                showsHorizontalScrollIndicator={false}
                {...LIST_VIRTUALIZATION_PROPS}
                ListFooterComponent={directoryFooter}
                contentContainerStyle={[
                  styles.content,
                  {
                    paddingTop: HEADER_BAR_HEIGHT,
                    paddingBottom:
                      HEADER_BAR_HEIGHT +
                      bottomDockPadding({
                        bottomInset: insets.bottom,
                        dockHeight: headerHidden ? 0 : dockHeight,
                        guestBarHeight: showGuestBar ? guestBarHeight + 12 : 0,
                      }),
                  },
                ]}
                contentInsetAdjustmentBehavior="automatic"
                data={rows}
                keyExtractor={(row) => row.key}
                stickyHeaderIndices={
                  headerHidden ? [COMMUNITY_SEARCH_ROW_INDEX] : undefined
                }
                removeClippedSubviews={false}
                onEndReached={handleEndReached}
                onEndReachedThreshold={0.6}
                {...headerDrag.events}
                onScroll={(event) => {
                  pull.onScroll(event);
                  headerDrag.scroll(event.nativeEvent.contentOffset.y);
                }}
                scrollEventThrottle={16}
                onScrollEndDrag={() => {
                  headerDrag.end();
                  pull.onScrollEndDrag();
                }}
                renderItem={renderRow}
                showsVerticalScrollIndicator={SHOWS_SCROLL_INDICATOR}
              />
            </GestureDetector>
          </View>
          {pull.loader}
        </View>
      </GestureDetector>
      {showGuestBar ? (
        <View
          onLayout={(event) =>
            setGuestBarHeight(event.nativeEvent.layout.height)
          }
          pointerEvents="box-none"
          style={[styles.authDock, { bottom: dockHeight + insets.bottom + 12 }]}
        >
          <GuestAuthBar />
        </View>
      ) : null}
      <MobileBottomNav onHeightChange={setDockHeight} />
      {createOpen && user && (!quota || quota.canCreate) ? (
        <CommunityCreateDialog
          key={user.id}
          userId={user.id}
          onClose={closeCreate}
          onCreated={(slug) => {
            setCreateOpen(false);
            void native.refresh();
            router.push({ params: { slug }, pathname: "/a/[slug]" });
          }}
        />
      ) : null}
      {quota && createOpen && !quota.canCreate ? (
        <DialogPanel
          title="Founding is earned"
          description=""
          onClose={closeCreate}
        >
          <CommunityCreationGate quota={quota} />
        </DialogPanel>
      ) : null}
    </View>
  );
  return (
    <SidebarReveal
      placeholder={
        <CommunitySidebarPlaceholder
          side="right"
          onClose={() => stats.handleOpenChange(false)}
        />
      }
      side="right"
      open={stats.open}
      onOpenChange={stats.handleOpenChange}
      sidebar={stats.sidebar}
    >
      {directoryPage}
    </SidebarReveal>
  );
}

function CommunityLoadingState({ count = 2 }: { count?: 1 | 2 }) {
  const { theme } = useAppTheme();
  return (
    <View
      accessibilityLabel="Loading communities"
      accessibilityRole="progressbar"
      accessibilityState={{ busy: true }}
      style={styles.loadingState}
    >
      <View
        style={[styles.loadingCard, { backgroundColor: theme.dividerLine }]}
      />
      {count > 1 ? (
        <View
          style={[styles.loadingCard, { backgroundColor: theme.dividerLine }]}
        />
      ) : null}
    </View>
  );
}

function CommunityEmptyState({
  activeLabel,
  failed,
  onRetry,
  searching,
}: {
  activeLabel: string;
  failed: boolean;
  onRetry: () => void;
  searching: boolean;
}) {
  const { theme } = useAppTheme();
  const title = searching
    ? "No communities match that search"
    : `Nothing in ${activeLabel} yet`;
  const body = searching
    ? "Nothing here answers to that name. Try a broader word, a topic instead of a title, or look for the people you already follow."
    : "This shelf is waiting on its first community. Make one for the thing you keep coming back to: a game, a language, a city, a weekly ritual. Name it, set the tone, and the regulars find their way in.";
  return (
    <View style={styles.empty}>
      <Image
        contentFit="contain"
        source={noSearchImage}
        style={styles.emptyImage}
      />
      <Text style={[styles.emptyTitle, { color: theme.inputText }]}>
        {failed ? "We couldn’t load the communities right now." : title}
      </Text>
      <Text style={[styles.emptyBody, { color: theme.dividerText }]}>
        {failed ? "Check your connection, then try again." : body}
      </Text>
      {failed ? (
        <SettingsButton
          label="Try again"
          onPress={onRetry}
          radius={8}
          size="sm"
          tone="gray"
        />
      ) : null}
    </View>
  );
}

// eslint-disable-next-line sort-keys
const styles = StyleSheet.create({
  authDock: {
    left: 0,
    position: "absolute",
    right: 0,
    zIndex: 60,
  },
  browseCountRow: {
    alignItems: "center",
    flexDirection: "row",
    paddingBottom: 12,
    paddingHorizontal: COMMUNITY_PAGE_GUTTER,
    paddingTop: 0,
  },
  browseHeading: {
    alignItems: "center",
    flexDirection: "row",
    gap: 10,
    paddingBottom: 12,
    paddingHorizontal: COMMUNITY_PAGE_GUTTER,
    paddingTop: 32,
  },
  browseTitle: { fontFamily: "SofiaProBold", fontSize: 18 },
  cardWrap: { paddingBottom: 16, paddingHorizontal: COMMUNITY_PAGE_GUTTER },
  categoryCount: {
    fontFamily: "SofiaProReg",
    fontSize: 12,
    fontVariant: ["tabular-nums"],
  },
  content: { paddingTop: 0 },
  countStrong: {
    fontFamily: "SofiaProBold",
    fontSize: 14,
    fontVariant: ["tabular-nums"],
  },
  empty: {
    alignItems: "center",
    gap: 12,
    justifyContent: "flex-start",
    marginHorizontal: COMMUNITY_PAGE_GUTTER,
    paddingHorizontal: 24,
    paddingVertical: 64,
  },
  emptyBody: {
    fontFamily: "SofiaProReg",
    fontSize: 12,
    lineHeight: 19.5,
    maxWidth: 320,
    textAlign: "center",
  },
  emptyImage: { height: 96, width: 96 },
  emptyTitle: { fontFamily: "SofiaProMed", fontSize: 14 },
  heroContent: {
    gap: 16,
    paddingHorizontal: COMMUNITY_PAGE_GUTTER,
    paddingTop: 20,
    paddingBottom: 6,
  },
  wideHero: { alignItems: "center", flexDirection: "row" },
  heroMark: { height: 44, width: 44 },
  heroTitle: {
    fontFamily: "SofiaProBold",
    fontSize: 26,
    letterSpacing: -0.6,
    lineHeight: 32,
  },
  chromeFollow: { flex: 1 },
  refreshLabel: { fontFamily: "SofiaProReg", fontSize: 12, marginLeft: "auto" },
  // The pull shifts this view, so the list needs to be allowed to fill it and
  // the wrapper needs a positioning context for the absolutely-placed loader.
  listShift: {
    flex: 1,
  },
  listWrap: {
    flex: 1,
    overflow: "hidden",
    position: "relative",
  },
  loadingCard: { borderRadius: 16, height: 280 },
  loadingState: { gap: 16, padding: 32 },
  rail: { paddingTop: 18 },
  root: { flex: 1 },
  search: {
    flex: 1,
    alignItems: "center",
    borderCurve: "continuous",
    borderRadius: 12,
    flexDirection: "row",
    gap: 12,
    minHeight: 46,
    paddingHorizontal: 12,
  },
  searchBand: {
    alignItems: "center",
    flexDirection: "row",
    gap: 12,
    paddingHorizontal: COMMUNITY_PAGE_GUTTER,
    paddingVertical: 8,
  },
  searchInput: {
    flex: 1,
    fontFamily: "SofiaProReg",
    fontSize: 14,
    minHeight: 46,
  },
});
