import {
  externalProfilePath,
  personKey,
  updatePeopleFollow,
} from "@asm/protocols/discovery";
import type {
  ExplorePeopleSourceFilter,
  ExplorePerson,
  ExplorePersonSource,
} from "@asm/protocols/discovery";
import { FlashList } from "@shopify/flash-list";
import type { FlashListRef } from "@shopify/flash-list";
import { Image } from "expo-image";
import { useRouter } from "expo-router";
import type { Href } from "expo-router";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Ref } from "react";
import type { ScrollViewInstance, ScrollViewProps } from "react-native";
import {
  useWindowDimensions,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { GestureDetector } from "react-native-gesture-handler";

import noSearchImage from "@/assets/images/nosearch.png";
import { toast } from "@/components/feedback/toast";
import { usePullToRefresh } from "@/components/feedback/use-pull-to-refresh";
import { Gradient3D } from "@/components/surface/gradient-3d";
import { btnGray } from "@/components/surface/recipes";
import { authClient } from "@/features/auth/lib/auth-client";
import { useInstall } from "@/features/auth/state/install";
import { useSessionContext } from "@/features/auth/state/session";
import {
  HEADER_BAR_HEIGHT,
  resetHeaderScroll,
} from "@/features/feed/lib/header-visibility";
import { useHeaderDrag } from "@/features/feed/lib/use-header-drag";
import { useExternalFollowRevision } from "@/features/feed/state/use-external-follow";
import { invalidateProtocolResources } from "@/features/network/state/use-protocol-resource";
import { getApiBaseUrl } from "@/lib/network/api-env";
import { useAppTheme } from "@/theme";

import { ExploreApiError, mutateExploreFollow } from "../../lib/explore-api";
import {
  exploreColumns,
  exploreDrawDistance,
} from "../../lib/explore-navigation";
import {
  applyPendingFollows,
  explorePeopleFetchMode,
  nextPeopleCursor,
  reconcilePeoplePage,
  followWriteKey,
  ExplorePeopleApiError,
  fetchExplorePeoplePage,
  mergePeoplePages,
  mutateExternalFollow,
} from "../../lib/explore-people-api";
import {
  ExploreDirectoryPersonCard,
  ExplorePersonPreview,
} from "./explore-people-card";
import { ExplorePeopleControls } from "./explore-people-controls";
import { ExplorePeopleDirectorySkeleton } from "./explore-people-skeleton";

const MAINTAIN_POSITION = { disabled: true };

interface FollowOverride {
  followers: number;
  isFollowing: boolean;
}

function sourceUnavailableText(
  sources: readonly ExplorePersonSource[]
): string {
  const names = {
    asm: "asocialmedia",
    bluesky: "Bluesky",
    mastodon: "Mastodon",
  };
  const affected = sources.map((source) => names[source]).join(" and ");
  if (sources.length === 3) {
    return "People directory is temporarily unavailable.";
  }
  return `${
    affected + (sources.length === 1 ? " is" : " are")
  } temporarily unavailable. Showing available results.`;
}

function itemKey(item: ExplorePerson): string {
  return personKey(item);
}

function itemType(item: ExplorePerson): string {
  if (item.isNew && item.joinedAt) {
    return "new";
  }
  return item.bannerUrl ? "header" : "standard";
}

export const ExplorePeopleScreen = memo(
  ({
    bottomInset,
    enabled,
    isActive,
  }: {
    bottomInset: number;
    enabled: boolean;
    isActive: boolean;
  }) => {
    const router = useRouter();
    const { isPending: sessionPending, user } = useSessionContext();
    const viewerId = user?.id;
    const remote = useExternalFollowRevision(
      (state) => state.remote[viewerId ?? "guest"] ?? 0
    );
    const { runWithInstallToken } = useInstall();
    const { isDark, theme } = useAppTheme();

    const { width, height } = useWindowDimensions();
    const columns = exploreColumns(width, "people");
    const [previewKey, setPreviewKey] = useState<string | null>(null);
    const [search, setSearch] = useState("");
    const [deferredSearch, setDeferredSearch] = useState("");
    const [sourceFilter, setSourceFilter] =
      useState<ExplorePeopleSourceFilter>("all");
    const [newOnly, setNewOnly] = useState(false);
    const [followingOnly, setFollowingOnly] = useState(false);

    const [rows, setRows] = useState<ExplorePerson[]>([]);
    const [pending, setPending] = useState(new Map<string, boolean>());
    const items = useMemo(
      () => applyPendingFollows(rows, pending, viewerId),
      [pending, rows, viewerId]
    );
    const preview =
      previewKey && isActive
        ? items.find((person) => personKey(person) === previewKey)
        : undefined;
    const activeWrites = useRef(new Set<string>());
    const committedDuringRead = useRef(new Map<string, FollowOverride>());
    const [nextCursor, setNextCursor] = useState<string | null>(null);
    const [unavailableSources, setUnavailableSources] = useState<
      ExplorePersonSource[]
    >([]);
    const [status, setStatus] = useState<
      "idle" | "loading" | "success" | "error"
    >("idle");
    const [errorCode, setErrorCode] = useState<string | null>(null);
    const [refreshing, setRefreshing] = useState(false);
    const [loadingMore, setLoadingMore] = useState(false);
    const [appendError, setAppendError] = useState(false);
    const [warming, setWarming] = useState(false);
    const [lastPageEmpty, setLastPageEmpty] = useState(false);

    const activeControllerRef = useRef<AbortController | null>(null);
    const requestGenerationRef = useRef(0);
    const listRef = useRef<FlashListRef<ExplorePerson>>(null);
    const loadedKeyRef = useRef<string | null>(null);
    const loadedRemoteRef = useRef(remote);
    const queryKey = JSON.stringify([
      viewerId ?? "guest",
      deferredSearch,
      sourceFilter,
      newOnly,
      followingOnly,
    ]);

    useEffect(() => {
      const timer = setTimeout(() => {
        setDeferredSearch(search.trim());
      }, 300);
      return () => clearTimeout(timer);
    }, [search]);

    const fetchPage = useCallback(
      async (cursor: string | null, mode: "initial" | "refresh" | "append") => {
        if (followingOnly && !viewerId) {
          activeControllerRef.current?.abort();
          activeControllerRef.current = null;
          requestGenerationRef.current += 1;
          setRefreshing(false);
          setLoadingMore(false);
          setAppendError(false);
          setErrorCode(null);
          setRows([]);
          setNextCursor(null);
          setStatus("success");
          loadedKeyRef.current = queryKey;
          return;
        }
        if (mode === "append" && activeControllerRef.current) {
          return;
        }
        if (mode !== "append") {
          activeControllerRef.current?.abort();
          requestGenerationRef.current += 1;
        }
        const generation = requestGenerationRef.current;
        const controller = new AbortController();
        activeControllerRef.current = controller;
        committedDuringRead.current.clear();

        setAppendError(false);
        if (mode === "initial") {
          setWarming(false);
          setStatus("loading");
          setUnavailableSources([]);
          setNextCursor(null);
          setLastPageEmpty(false);
          setErrorCode(null);
        } else if (mode === "refresh") {
          setRefreshing(true);
          setErrorCode(null);
        } else {
          setLoadingMore(true);
        }

        const finish = () => {
          if (activeControllerRef.current === controller) {
            activeControllerRef.current = null;
            setRefreshing(false);
            setLoadingMore(false);
          }
        };

        try {
          const cookie = await authClient.getCookie();
          const page = await fetchExplorePeoplePage(
            {
              cursor,
              followingOnly,
              newOnly,
              query: deferredSearch,
              source: sourceFilter,
            },
            {
              apiBase: getApiBaseUrl(),
              cookie,
              signal: controller.signal,
            }
          );
          if (
            controller.signal.aborted ||
            generation !== requestGenerationRef.current
          ) {
            finish();
            return;
          }
          const reconciled = reconcilePeoplePage(
            page.items,
            committedDuringRead.current
          );
          setRows((current) =>
            mode === "append"
              ? mergePeoplePages(current, reconciled)
              : reconciled
          );
          if (mode !== "append") {
            setWarming(mode === "initial" && Boolean(page.mastodonPending));
          }
          setNextCursor(
            mode === "append"
              ? nextPeopleCursor(cursor, page.nextCursor)
              : page.nextCursor
          );
          setLastPageEmpty(page.items.length === 0);
          setUnavailableSources((current) =>
            mode === "append"
              ? [...new Set([...current, ...page.unavailableSources])]
              : page.unavailableSources
          );
          setStatus("success");
          setErrorCode(null);
          loadedKeyRef.current = queryKey;
          loadedRemoteRef.current = remote;
          finish();
        } catch (error) {
          if (
            controller.signal.aborted ||
            generation !== requestGenerationRef.current
          ) {
            finish();
            return;
          }
          const code =
            error instanceof ExplorePeopleApiError ? error.code : "unavailable";
          if (mode === "append") {
            setAppendError(true);
          } else {
            setErrorCode(code);
            if (mode === "initial") {
              setStatus("error");
            }
          }
          finish();
        }
      },
      [
        deferredSearch,
        followingOnly,
        newOnly,
        queryKey,
        remote,
        sourceFilter,
        viewerId,
      ]
    );

    const activeRef = useRef(isActive);
    useEffect(() => {
      activeRef.current = isActive;
    }, [isActive]);

    useEffect(() => {
      if (!enabled || (sessionPending && !viewerId)) {
        return;
      }
      const mode = explorePeopleFetchMode({
        loadedKey: loadedKeyRef.current,
        nextKey: queryKey,
        remoteChanged: remote !== loadedRemoteRef.current,
      });
      if (mode === "skip") {
        return;
      }
      if (mode === "initial") {
        if (activeRef.current) {
          resetHeaderScroll();
        }
        listRef.current?.scrollToOffset({ animated: false, offset: 0 });
      }
      // oxlint-disable-next-line react/set-state-in-effect -- kicks off the network read for the active filter set.
      void fetchPage(null, mode);
      return () => {
        requestGenerationRef.current += 1;
        activeControllerRef.current?.abort();
      };
      // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Remote follows update People results in place.
    }, [enabled, fetchPage, queryKey, sessionPending, viewerId, remote]);

    useEffect(() => {
      if (!enabled || !isActive || !warming) {
        return;
      }
      const timeout = setTimeout(() => {
        setWarming(false);
        if (!activeControllerRef.current) {
          void fetchPage(null, "refresh");
        }
      }, 9000);
      return () => clearTimeout(timeout);
    }, [enabled, isActive, warming, fetchPage]);

    const handleRefresh = useCallback(() => {
      void fetchPage(null, "refresh");
    }, [fetchPage]);

    const handleLoadMore = useCallback(() => {
      if (
        !isActive ||
        !nextCursor ||
        loadingMore ||
        refreshing ||
        status !== "success" ||
        appendError
      ) {
        return;
      }
      void fetchPage(nextCursor, "append");
    }, [
      appendError,
      fetchPage,
      isActive,
      loadingMore,
      nextCursor,
      refreshing,
      status,
    ]);

    // FlashList may not fire onEndReached again when a filtered page adds no cells.
    useEffect(() => {
      if (lastPageEmpty && nextCursor) {
        // oxlint-disable-next-line react/set-state-in-effect -- continue the network read after an empty page.
        handleLoadMore();
      }
    }, [handleLoadMore, lastPageEmpty, nextCursor]);

    const handleClearFilters = useCallback(() => {
      setSearch("");
      setDeferredSearch("");
      setSourceFilter("all");
      setNewOnly(false);
      setFollowingOnly(false);
    }, []);

    const currentDirectory = useRef({
      viewerId,
      fetchPage,
      followingOnly,
      enabled,
    });
    useEffect(() => {
      currentDirectory.current = {
        viewerId,
        fetchPage,
        followingOnly,
        enabled,
      };
      return () => {
        currentDirectory.current.enabled = false;
      };
    }, [enabled, fetchPage, followingOnly, viewerId]);

    const handleToggleFollowing = useCallback(() => {
      if (!viewerId) {
        router.push("/(auth)/login");
        return;
      }
      setFollowingOnly((value) => !value);
    }, [router, viewerId]);

    const handleOpenPerson = useCallback(
      (person: ExplorePerson) => {
        if (person.source !== "asm") {
          router.push(externalProfilePath(person.id) as Href);
          return;
        }
        router.push({
          params: { username: person.handle },
          pathname: "/users/[username]",
        });
      },
      [router]
    );

    const handleToggleFollow = useCallback(
      async (person: ExplorePerson, next: boolean) => {
        if (!viewerId) {
          router.push("/(auth)/login");
          return;
        }
        const key = personKey(person);
        const writeKey = followWriteKey(viewerId, person);
        if (activeWrites.current.has(writeKey)) {
          return;
        }
        activeWrites.current.add(writeKey);
        setPending((current) => new Map(current).set(writeKey, next));

        const finishWrite = () => {
          activeWrites.current.delete(writeKey);
          setPending((current) => {
            const remaining = new Map(current);
            remaining.delete(writeKey);
            return remaining;
          });
        };

        const applyFollowState = (state: FollowOverride) => {
          if (viewerId !== currentDirectory.current.viewerId) {
            return;
          }
          committedDuringRead.current.set(key, state);
          setRows((current) => {
            const row = current.find((item) => personKey(item) === key);
            return updatePeopleFollow(current, key, {
              ...state,
              followers:
                row && row.source !== "asm" ? row.followers : state.followers,
            });
          });
        };

        try {
          const cookie = await authClient.getCookie();
          if (person.source === "asm") {
            const result = await runWithInstallToken(
              () =>
                mutateExploreFollow(person.id, next, {
                  apiBase: getApiBaseUrl(),
                  cookie,
                }),
              (err) => err instanceof ExploreApiError && err.status === 403
            );
            if (!result) {
              finishWrite();
              return;
            }
            applyFollowState({
              followers: result.followers,
              isFollowing: result.isFollowedByUser,
            });
          } else {
            const result = await mutateExternalFollow(person, next, {
              apiBase: getApiBaseUrl(),
              cookie,
            });
            applyFollowState({
              followers: person.followers,
              isFollowing: result.following,
            });
            useExternalFollowRevision.getState().changed(viewerId);
            invalidateProtocolResources("discovery-suggestions:");
            toast({
              description: result.following
                ? "Posts from this account can appear in Following."
                : "Removed from your asocialmedia follows.",
              title: result.following ? "Following in ASM" : "Unfollowed",
            });
          }
          const directory = currentDirectory.current;
          if (
            directory.enabled &&
            directory.viewerId === viewerId &&
            directory.followingOnly &&
            !next
          ) {
            void directory.fetchPage(null, "refresh");
          }
        } catch (error) {
          finishWrite();
          toast({
            title:
              error instanceof Error
                ? error.message
                : "Couldn't update follow. Please try again.",
            variant: "destructive",
          });
          throw error;
        }
        finishWrite();
      },
      [router, runWithInstallToken, viewerId]
    );

    const hasActiveFilters =
      search.trim().length > 0 ||
      sourceFilter !== "all" ||
      newOnly ||
      followingOnly;

    const headerDrag = useHeaderDrag(isActive);
    const pull = usePullToRefresh({
      offsetTop: HEADER_BAR_HEIGHT,
      failed: status === "error" || errorCode !== null,
      onRefresh: handleRefresh,
      refreshing,
      updatedMessage: "People updated",
    });

    const {
      nativeScrollGesture,
      onScrollEndDrag: handleScrollEndDrag,
      onScrollOffset: reportPullOffset,
    } = pull;
    const scrolledKeyRef = useRef(queryKey);
    useEffect(() => {
      if (scrolledKeyRef.current === queryKey) {
        return;
      }
      scrolledKeyRef.current = queryKey;
      reportPullOffset(0);
    }, [queryKey, reportPullOffset]);
    const renderScrollComponent = useCallback(
      (props: ScrollViewProps & { ref?: Ref<ScrollViewInstance> }) => (
        <GestureDetector gesture={nativeScrollGesture}>
          <ScrollView
            showsHorizontalScrollIndicator={false}
            showsVerticalScrollIndicator={false}
            {...props}
            removeClippedSubviews={false}
          />
        </GestureDetector>
      ),
      [nativeScrollGesture]
    );

    const renderItem = useCallback(
      ({ item }: { item: ExplorePerson }) => (
        <View style={styles.cell}>
          <ExploreDirectoryPersonCard
            followers={item.followers}
            hideFollow={item.source === "asm" && item.id === viewerId}
            isFollowing={item.following}
            onPress={(person) => setPreviewKey(personKey(person))}
            onToggleFollow={handleToggleFollow}
            person={item}
          />
        </View>
      ),
      [handleToggleFollow, viewerId]
    );

    const header = useMemo(
      () => (
        <View style={styles.header}>
          <ExplorePeopleControls
            search={search}
            fetching={
              Boolean(deferredSearch) && (status === "loading" || refreshing)
            }
            onSearch={setSearch}
            followingOnly={followingOnly}
            hasActiveFilters={hasActiveFilters}
            newOnly={newOnly}
            onClearFilters={handleClearFilters}
            onSourceChange={setSourceFilter}
            onToggleFollowing={handleToggleFollowing}
            onToggleNew={() => setNewOnly((value) => !value)}
            sourceFilter={sourceFilter}
          />
          {unavailableSources.length > 0 ? (
            <View
              style={[
                styles.partialBanner,
                {
                  backgroundColor: theme.cardBg,
                  borderColor: theme.cardBorder,
                },
              ]}
            >
              <Text style={[styles.partialText, { color: theme.dividerText }]}>
                {sourceUnavailableText(unavailableSources)}
              </Text>
              <Pressable
                accessibilityRole="button"
                disabled={refreshing}
                onPress={handleRefresh}
              >
                <Text style={styles.retryLink}>Retry</Text>
              </Pressable>
            </View>
          ) : null}
        </View>
      ),
      [
        deferredSearch,
        followingOnly,
        handleClearFilters,
        handleRefresh,
        handleToggleFollowing,
        hasActiveFilters,
        newOnly,
        refreshing,
        search,
        sourceFilter,
        status,
        theme.cardBg,
        theme.cardBorder,
        theme.dividerText,
        unavailableSources,
      ]
    );

    const gray = btnGray(isDark).resting;
    let empty: React.ReactNode = null;
    if (status === "loading" || status === "idle") {
      empty = <ExplorePeopleDirectorySkeleton />;
    } else if (status === "error") {
      empty = (
        <View style={styles.stateBox}>
          <Text style={[styles.errorText, { color: theme.errorBannerText }]}>
            {errorCode === "rate_limited"
              ? "Too many requests right now. Please wait a moment and try again."
              : "We couldn't load people right now. Please try again."}
          </Text>
          <Pressable accessibilityRole="button" onPress={handleRefresh}>
            <Gradient3D
              colors={gray.colors}
              radius={9999}
              shadows={gray.shadows}
              style={styles.stateButton}
            >
              <Text style={[styles.stateButtonText, { color: gray.text }]}>
                Retry
              </Text>
            </Gradient3D>
          </Pressable>
        </View>
      );
    } else if (
      items.length === 0 &&
      !nextCursor &&
      unavailableSources.length === 0
    ) {
      empty = (
        <View style={styles.stateBox}>
          <Image
            contentFit="contain"
            source={noSearchImage}
            style={styles.emptyImage}
          />
          <Text style={[styles.emptyTitle, { color: theme.inputText }]}>
            No people match those filters
          </Text>
          <Text style={[styles.emptyBody, { color: theme.dividerText }]}>
            Try a different name or handle, or clear the filters to see everyone
            again.
          </Text>
          {hasActiveFilters ? (
            <Pressable accessibilityRole="button" onPress={handleClearFilters}>
              <Gradient3D
                colors={gray.colors}
                radius={9999}
                shadows={gray.shadows}
                style={styles.stateButton}
              >
                <Text style={[styles.stateButtonText, { color: gray.text }]}>
                  Clear filters
                </Text>
              </Gradient3D>
            </Pressable>
          ) : null}
        </View>
      );
    }

    let footer: React.ReactNode = null;
    if (loadingMore) {
      footer = (
        <View style={styles.footer}>
          <ExplorePeopleDirectorySkeleton compact />
        </View>
      );
    } else if (appendError) {
      footer = (
        <View style={styles.stateBox}>
          <Text style={[styles.errorText, { color: theme.errorBannerText }]}>
            Couldn't load more people right now.
          </Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              if (nextCursor) {
                void fetchPage(nextCursor, "append");
              }
            }}
          >
            <Gradient3D
              colors={gray.colors}
              radius={9999}
              shadows={gray.shadows}
              style={styles.stateButton}
            >
              <Text style={[styles.stateButtonText, { color: gray.text }]}>
                Retry
              </Text>
            </Gradient3D>
          </Pressable>
        </View>
      );
    }

    return (
      <GestureDetector gesture={pull.gesture}>
        <View style={styles.root}>
          <View style={{ flex: 1 }}>
            <FlashList
              ref={listRef}
              contentContainerStyle={{
                paddingBottom: bottomInset,
                paddingHorizontal: 8,
                paddingTop: HEADER_BAR_HEIGHT + 16,
              }}
              data={empty ? [] : items}
              drawDistance={exploreDrawDistance(height, isActive)}
              getItemType={itemType}
              keyboardShouldPersistTaps="handled"
              keyExtractor={itemKey}
              ListEmptyComponent={
                empty ? (
                  <View style={styles.emptyWrap}>{empty}</View>
                ) : undefined
              }
              ListFooterComponent={footer ?? undefined}
              ListHeaderComponent={header}
              maintainVisibleContentPosition={MAINTAIN_POSITION}
              masonry
              numColumns={columns}
              onEndReached={handleLoadMore}
              onEndReachedThreshold={2}
              {...headerDrag.events}
              onScroll={(event) => {
                pull.onScroll(event);
                headerDrag.scroll(event.nativeEvent.contentOffset.y);
              }}
              onScrollEndDrag={() => {
                headerDrag.end();
                handleScrollEndDrag();
              }}
              optimizeItemArrangement={false}
              renderItem={renderItem}
              renderScrollComponent={renderScrollComponent}
              scrollEventThrottle={16}
              showsHorizontalScrollIndicator={false}
              showsVerticalScrollIndicator={false}
            />
          </View>
          {pull.loader}
          {preview ? (
            <ExplorePersonPreview
              key={personKey(preview)}
              person={preview}
              hideFollow={preview.source === "asm" && preview.id === viewerId}
              pending={pending.has(followWriteKey(viewerId ?? "", preview))}
              onClose={() => setPreviewKey(null)}
              onOpen={handleOpenPerson}
              onToggleFollow={handleToggleFollow}
            />
          ) : null}
        </View>
      </GestureDetector>
    );
  }
);
ExplorePeopleScreen.displayName = "ExplorePeopleScreen";

const styles = StyleSheet.create({
  cell: { paddingHorizontal: 8 },
  emptyBody: {
    fontFamily: "SofiaProReg",
    fontSize: 13,
    maxWidth: 300,
    textAlign: "center",
  },
  emptyImage: { height: 124, width: 164 },
  emptyTitle: {
    fontFamily: "SofiaProBold",
    fontSize: 15,
    textAlign: "center",
  },
  emptyWrap: { paddingHorizontal: 8 },
  errorText: {
    fontFamily: "SofiaProReg",
    fontSize: 13,
    textAlign: "center",
  },
  footer: { paddingHorizontal: 8, paddingTop: 4 },
  header: { gap: 16, paddingBottom: 16, paddingHorizontal: 8 },
  partialBanner: {
    alignItems: "center",
    borderCurve: "continuous",
    borderRadius: 12,
    borderWidth: 1,
    flexDirection: "row",
    gap: 10,
    justifyContent: "space-between",
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  partialText: {
    flex: 1,
    fontFamily: "SofiaProReg",
    fontSize: 12,
    lineHeight: 16,
  },
  retryLink: {
    color: "#f97316",
    fontFamily: "SofiaProBold",
    fontSize: 12,
  },
  root: { flex: 1, overflow: "hidden", position: "relative" },
  shift: { flex: 1 },
  stateBox: {
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 20,
    paddingVertical: 32,
  },
  stateButton: {
    alignItems: "center",
    justifyContent: "center",
    minHeight: 36,
    paddingHorizontal: 18,
  },
  stateButtonText: {
    fontFamily: "SofiaProBold",
    fontSize: 13,
  },
});
