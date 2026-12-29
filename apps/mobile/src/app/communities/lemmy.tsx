import { lemmyReplyTree } from "@asm/protocols/contracts";
import type {
  LemmyCommunity,
  LemmyPost,
  LemmySort,
  LemmyReplyNode,
} from "@asm/protocols/contracts";
import { recordLemmyVisit } from "@asm/ui/lib/community-history";
import { Redirect, useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FlatList, Pressable, ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { CommunityFeedSkeleton } from "@/features/communities/components/community-feed-skeleton";
import {
  LemmyAvatar,
  LemmyCommunityHeader,
} from "@/features/communities/components/lemmy-community-card";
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
import { FeedSkeleton } from "@/features/feed/components/feed-skeleton";
import { MobileBottomNav } from "@/features/home/components/mobile-bottom-nav";
import { MobileHeader } from "@/features/home/components/mobile-header";
import { useUnreadNotificationCount } from "@/features/notifications/state/use-unread-count";
import { PostDetailSkeleton } from "@/features/post/components/post-detail-skeleton";
import { SettingsButton } from "@/features/settings/components/settings-ui";
import { bottomDockPadding } from "@/lib/layout/bottom-dock-layout";
import type { ViewToken } from "@/lib/layout/list-virtualization";
import { LIST_VIRTUALIZATION_PROPS } from "@/lib/layout/list-virtualization";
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
  const listRef = useRef<FlatList<LemmyPost | LemmyReplyNode>>(null);
  const [dockHeight, setDockHeight] = useState(56);
  // The reader is keyed by viewer, content preferences and target. Retain only
  // its header across a sort or page request, never a previous list of posts.
  const [pendingHeader, setPendingHeader] = useState<LemmyCommunity | null>(
    null
  );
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
  const keepHeader =
    !discussion &&
    !data &&
    (result.loading || (pages.page > 1 && Boolean(result.error)));
  const community = data?.community ?? (keepHeader ? pendingHeader : null);
  if (pendingHeader && !keepHeader) {
    setPendingHeader(null);
  }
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
        listRef.current?.scrollToOffset({ offset: 0, animated: false });
        setVisiblePosts(new Set());
        setPendingHeader(community);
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
  let emptyContent;
  if (!data) {
    emptyContent = result.loading ? (
      <FeedSkeleton count={3} source="asm" />
    ) : (
      fallback
    );
  } else if (!thread?.partial) {
    emptyContent = (
      <Text
        className="font-sofiaProSoft py-6 text-center text-sm"
        style={muted}
      >
        {discussion
          ? "No public replies to show."
          : "No public posts on this page."}
      </Text>
    );
  }
  return (
    <View className="flex-1" style={{ backgroundColor: theme.containerBg }}>
      <MobileHeader
        user={user ? { ...user, username: user.username ?? user.name } : null}
        hideOnScroll={false}
        onBack={back}
        backLabel="Go back"
        unreadCount={unreadCount}
      />
      {community ? (
        <LemmyMatureNotice
          mature={community.nsfw || Boolean(thread?.post.nsfw)}
          key={result.scope}
        >
          <View className="flex-1 flex-row">
            <FlatList<LemmyPost | LemmyReplyNode>
              ref={listRef}
              {...LIST_VIRTUALIZATION_PROPS}
              viewabilityConfig={PREVIEW_VIEWABILITY}
              onViewableItemsChanged={discussion ? undefined : handleViewable}
              extraData={visiblePosts}
              style={{ flex: 1 }}
              showsVerticalScrollIndicator={false}
              contentContainerStyle={{ paddingBottom }}
              data={feedPage?.posts ?? replies}
              refreshing={Boolean(data && result.loading)}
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
                      <View
                        className="flex-row items-center gap-3 border-b px-4 py-3"
                        style={{ borderBottomColor: theme.cardBorder }}
                      >
                        <Pressable
                          className="min-w-0 flex-1 flex-row items-center gap-3 active:opacity-70"
                          accessibilityLabel={`Open ${community.title} on Lemmy`}
                          accessibilityRole="link"
                          onPress={() =>
                            router.push({
                              pathname: "/communities/lemmy",
                              params: { community: community.ref },
                            })
                          }
                        >
                          <LemmyAvatar community={community} size={38} />
                          <View className="min-w-0 flex-1">
                            <Text
                              className="font-sofiaProSoftBold text-base"
                              numberOfLines={1}
                              style={foreground}
                            >
                              {community.title}
                            </Text>
                            <Text
                              className="font-sofiaProSoft text-xs"
                              numberOfLines={1}
                              style={muted}
                            >
                              {community.handle}
                            </Text>
                          </View>
                        </Pressable>
                        <LemmySidebarButton community={community} />
                      </View>
                      <LemmyPostCard
                        post={thread.post}
                        matureCommunity={community.nsfw}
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
                      community={community}
                      sort={sort}
                      onSort={(nextSort) => {
                        if (nextSort !== sort) {
                          listRef.current?.scrollToOffset({
                            offset: 0,
                            animated: false,
                          });
                          setVisiblePosts(new Set());
                          setPendingHeader(community);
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
                  <LemmyMatureNotice mature={item.nsfw && !community.nsfw}>
                    <LemmyPostCard
                      post={item}
                      preview={{
                        viewer,
                        visible: result.focused && visiblePosts.has(item.id),
                      }}
                      matureCommunity={community.nsfw}
                    />
                  </LemmyMatureNotice>
                )
              }
              ListEmptyComponent={emptyContent}
              ListFooterComponent={
                data && history.length > 1 ? pager : undefined
              }
            />
            {sidebar ? (
              <ScrollView
                showsVerticalScrollIndicator={false}
                style={{ width: 320, flexGrow: 0, flexShrink: 0 }}
                contentContainerStyle={{ paddingBottom }}
              >
                <LemmySidebarCards community={community} />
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
