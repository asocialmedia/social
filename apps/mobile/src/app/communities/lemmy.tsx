import { lemmyReplyTree } from "@asm/protocols/contracts";
import type {
  LemmyPost,
  LemmySort,
  LemmyReplyNode,
} from "@asm/protocols/contracts";
import { recordLemmyVisit } from "@asm/ui/lib/community-history";
import { Redirect, useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { FlatList, ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { CommunityFeedSkeleton } from "@/features/communities/components/community-feed-skeleton";
import { LemmyCommunityHeader } from "@/features/communities/components/lemmy-community-card";
import { LemmyMatureNotice } from "@/features/communities/components/lemmy-content";
import { LemmyPagination } from "@/features/communities/components/lemmy-pagination";
import {
  LemmyPostCard,
  LemmyReply,
} from "@/features/communities/components/lemmy-post";
import {
  LemmySidebarCards,
  LemmySidebarButton,
  useLemmySidebar,
} from "@/features/communities/components/lemmy-sidebar";
import {
  firstLemmyPage,
  resolveLemmyPage,
} from "@/features/communities/lib/lemmy";
import { useLemmyViewer } from "@/features/communities/state/use-lemmy";
import { useLemmyReader } from "@/features/communities/state/use-lemmy-reader";
import { FeedErrorState } from "@/features/feed/components/feed-error-state";
import { MobileBottomNav } from "@/features/home/components/mobile-bottom-nav";
import { MobileHeader } from "@/features/home/components/mobile-header";
import { useUnreadNotificationCount } from "@/features/notifications/state/use-unread-count";
import { PostDetailSkeleton } from "@/features/post/components/post-detail-skeleton";
import { SettingsButton } from "@/features/settings/components/settings-ui";
import { bottomDockPadding } from "@/lib/layout/bottom-dock-layout";
import type { ViewToken } from "@/lib/layout/list-virtualization";
import { LIST_VIRTUALIZATION_PROPS } from "@/lib/layout/list-virtualization";
import { SHOWS_SCROLL_INDICATOR } from "@/lib/layout/scroll-indicator";
import { useAppTheme } from "@/theme";

const PREVIEW_VIEWABILITY = {
  minimumViewTime: 400,
  viewAreaCoveragePercentThreshold: 15,
};

export default function LemmyRoute() {
  const { community, post } = useLocalSearchParams<{
    community?: string;
    post?: string;
  }>();
  const viewer = useLemmyViewer();
  const target = community ?? post;
  if (
    !target ||
    typeof target !== "string" ||
    Boolean(community) === Boolean(post)
  ) {
    return <Redirect href="/communities" />;
  }
  return (
    <LemmyReader
      key={`${viewer.scope}:${post ? "post" : "community"}:${target}`}
      viewer={viewer}
      target={target}
      discussion={Boolean(post)}
    />
  );
}

function LemmyReader({
  viewer,
  target,
  discussion,
}: {
  viewer: ReturnType<typeof useLemmyViewer>;
  target: string;
  discussion: boolean;
}) {
  const { theme } = useAppTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { user } = viewer;
  const unreadCount = useUnreadNotificationCount(
    user?.id ?? null,
    Boolean(user)
  );
  const [visiblePosts, setVisiblePosts] = useState<ReadonlySet<string>>(
    new Set()
  );
  const handleViewable = useCallback(
    ({
      viewableItems,
    }: {
      viewableItems: ViewToken<LemmyPost | LemmyReplyNode>[];
    }) => {
      const visible = new Set<string>();
      for (const { isViewable, item } of viewableItems) {
        if (isViewable && "comments" in item && item.comments > 0) {
          visible.add(item.id);
        }
      }
      setVisiblePosts((previous) =>
        previous.size === visible.size &&
        [...visible].every((id) => previous.has(id))
          ? previous
          : visible
      );
    },
    []
  );
  const [dockHeight, setDockHeight] = useState(56);
  const [sort, setSort] = useState<LemmySort>("active");
  const [pages, setPages] = useState(firstLemmyPage);
  const cursor = pages.history[pages.page - 1]?.cursor;
  const result = useLemmyReader(
    viewer,
    discussion
      ? { kind: "discussion", post: target }
      : { kind: "feed", community: target, sort, cursor }
  );
  const data = result.data && "community" in result.data ? result.data : null;
  const thread = data && "post" in data ? data : undefined;
  useEffect(() => {
    if (user && data) {
      recordLemmyVisit(user.id, viewer.scope, data.community, thread?.post);
    }
  }, [user, viewer.scope, data, thread]);
  const replies = thread ? lemmyReplyTree(thread.comments) : [];
  const sidebar = useLemmySidebar();
  const paddingBottom = bottomDockPadding({
    bottomInset: insets.bottom,
    dockHeight,
  });
  const feedPage = useMemo(
    () => (data && "posts" in data ? resolveLemmyPage(pages, data) : null),
    [data, pages]
  );
  const history = feedPage?.history ?? pages.history.slice(0, pages.page);
  const pager = discussion ? undefined : (
    <LemmyPagination
      page={pages.page}
      lastKnown={history.length}
      onPage={(page) => {
        setVisiblePosts(new Set());
        setPages({ page, history });
      }}
    />
  );
  function back() {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace("/communities");
    }
  }
  const muted = { color: theme.dividerText };
  const foreground = { color: theme.inputText };
  const skeleton = discussion ? (
    <PostDetailSkeleton />
  ) : (
    <CommunityFeedSkeleton />
  );
  const fallback = result.loading ? (
    skeleton
  ) : (
    <View
      className="flex-1 items-center justify-center"
      style={{ paddingBottom }}
    >
      <FeedErrorState
        message={
          result.error
            ? "Lemmy is unavailable right now."
            : "This content is unavailable."
        }
        onRetry={() => {
          void result.refetch();
        }}
      />
      {pages.page > 1 ? pager : null}
    </View>
  );
  return (
    <View className="flex-1" style={{ backgroundColor: theme.containerBg }}>
      <MobileHeader
        user={user ? { ...user, username: user.username ?? user.name } : null}
        hideOnScroll={false}
        onBack={back}
        backLabel="Go back"
        unreadCount={unreadCount}
      />
      {data ? (
        <LemmyMatureNotice
          mature={data.community.nsfw || Boolean(thread?.post.nsfw)}
          key={result.scope}
        >
          <View className="flex-1 flex-row">
            <FlatList<LemmyPost | LemmyReplyNode>
              key={`${sort}:${pages.page}`}
              {...LIST_VIRTUALIZATION_PROPS}
              viewabilityConfig={PREVIEW_VIEWABILITY}
              onViewableItemsChanged={discussion ? undefined : handleViewable}
              extraData={visiblePosts}
              style={{ flex: 1 }}
              showsVerticalScrollIndicator={SHOWS_SCROLL_INDICATOR}
              contentContainerStyle={{ paddingBottom }}
              data={feedPage?.posts ?? replies}
              refreshing={result.loading}
              onRefresh={() => {
                void result.refetch();
              }}
              keyExtractor={(item) =>
                "comment" in item ? item.comment.id : item.id
              }
              ListHeaderComponent={
                <View>
                  {thread ? (
                    <>
                      <View className="flex-row items-center justify-between gap-3 px-4 pt-3">
                        <View className="shrink">
                          <SettingsButton
                            size="sm"
                            tone="gray"
                            label={data.community.handle}
                            onPress={() =>
                              router.push({
                                pathname: "/communities/lemmy",
                                params: { community: data.community.ref },
                              })
                            }
                          />
                        </View>
                        <LemmySidebarButton community={data.community} />
                      </View>
                      <LemmyPostCard
                        post={thread.post}
                        matureCommunity={data.community.nsfw}
                        detail
                      />
                      <Text
                        className="font-sofiaProSoftBold px-4 pt-4 pb-2 text-base"
                        style={foreground}
                      >
                        Discussion on Lemmy
                      </Text>
                      {thread.partial ? (
                        <View className="flex-row items-center gap-3 px-4">
                          <Text
                            className="font-sofiaProSoft flex-1 text-sm"
                            style={muted}
                          >
                            Only part of the discussion is available. Open the
                            original post for more.
                          </Text>
                          <SettingsButton
                            size="sm"
                            label="Retry"
                            tone="gray"
                            onPress={() => {
                              void result.refetch();
                            }}
                          />
                        </View>
                      ) : null}
                    </>
                  ) : (
                    <LemmyCommunityHeader
                      community={data.community}
                      sort={sort}
                      onSort={(nextSort) => {
                        if (nextSort !== sort) {
                          setVisiblePosts(new Set());
                          setSort(nextSort);
                          setPages(firstLemmyPage);
                        }
                      }}
                    />
                  )}
                </View>
              }
              renderItem={({ item, index }) =>
                "comment" in item ? (
                  <LemmyReply
                    node={item}
                    isLast={index === replies.length - 1}
                  />
                ) : (
                  <LemmyMatureNotice mature={item.nsfw && !data.community.nsfw}>
                    <LemmyPostCard
                      post={item}
                      preview={{
                        viewer,
                        visible: result.focused && visiblePosts.has(item.id),
                      }}
                      matureCommunity={data.community.nsfw}
                    />
                  </LemmyMatureNotice>
                )
              }
              ListEmptyComponent={
                thread?.partial ? undefined : (
                  <Text
                    className="font-sofiaProSoft py-6 text-center text-sm"
                    style={muted}
                  >
                    {discussion
                      ? "No public replies to show."
                      : "No public posts on this page."}
                  </Text>
                )
              }
              ListFooterComponent={pager}
            />
            {sidebar ? (
              <ScrollView
                style={{ width: 320, flexGrow: 0, flexShrink: 0 }}
                contentContainerStyle={{ paddingBottom }}
              >
                <LemmySidebarCards community={data.community} />
              </ScrollView>
            ) : null}
          </View>
        </LemmyMatureNotice>
      ) : (
        fallback
      )}
      <MobileBottomNav onHeightChange={setDockHeight} />
    </View>
  );
}

export { RouteErrorBoundary as ErrorBoundary } from "@/components/feedback/route-error-boundary";
