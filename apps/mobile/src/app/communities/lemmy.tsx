import { lemmyReplyTree } from "@asm/protocols/contracts";
import type {
  LemmyCommunity,
  LemmyPost,
  LemmySort,
  LemmyReplyNode,
} from "@asm/protocols/contracts";
import { recordLemmyVisit } from "@asm/ui/lib/community-history";
import { Image } from "expo-image";
import { Redirect, useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { FlatList } from "react-native";
import { Pressable, ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import notFoundImage from "@/assets/images/notfound.png";
import {
  SidebarReveal,
  useSidebarBack,
} from "@/components/surface/sidebar-reveal";
import { CommunityFeedSkeleton } from "@/features/communities/components/community-feed-skeleton";
import { CommunitySidebarPlaceholder } from "@/features/communities/components/community-sidebar-placeholder";
import {
  LemmyCommunityHeader,
  LemmyCompactHeader,
  LemmySortBar,
  VisitLemmyCommunity,
} from "@/features/communities/components/lemmy-community-card";
import { LemmyMatureNotice } from "@/features/communities/components/lemmy-content";
import { LemmyPagination } from "@/features/communities/components/lemmy-pagination";
import {
  LemmyPostCard,
  LemmyReply,
} from "@/features/communities/components/lemmy-post";
import { LemmyReaderList } from "@/features/communities/components/lemmy-reader-list";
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
import { RightSidebarContent } from "@/features/home/components/right-sidebar-content";
import { SidebarFooterLinks } from "@/features/home/components/sidebar-footer-links";
import { useUnreadNotificationCount } from "@/features/notifications/state/use-unread-count";
import { PostDetailSkeleton } from "@/features/post/components/post-detail-skeleton";
import { SettingsButton } from "@/features/settings/components/settings-ui";
import { bottomDockPadding } from "@/lib/layout/bottom-dock-layout";
import type { ViewToken } from "@/lib/layout/list-virtualization";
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
  const wide = useLemmySidebar();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const handleCloseSidebar = () => setSidebarOpen(false);
  const handleOpenSidebar = () => setSidebarOpen(true);
  useSidebarBack(sidebarOpen && !wide, handleCloseSidebar);
  const handleOpenCommunity = () => {
    handleCloseSidebar();
    if (discussion && community) {
      router.push({
        pathname: "/communities/lemmy",
        params: { community: community.ref },
      });
    }
  };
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
          ? "No public comments yet."
          : "No public posts in this selection."}
      </Text>
    );
  }
  const header = (
    <MobileHeader
      user={user ? { ...user, username: user.username ?? user.name } : null}
      hideOnScroll={false}
      onBack={back}
      backLabel="Go back"
      unreadCount={unreadCount}
    />
  );
  const cards = community ? (
    <>
      <LemmySidebarCards
        community={community}
        onCommunity={handleOpenCommunity}
      />
      <SidebarFooterLinks onClose={handleCloseSidebar} />
    </>
  ) : null;
  const sortProps = {
    sort,
    onOpenSidebar: handleOpenSidebar,
    onSort: (nextSort: LemmySort) => {
      listRef.current?.scrollToOffset({ offset: 0, animated: false });
      if (nextSort !== sort) {
        setVisiblePosts(new Set());
        setPendingHeader(community);
        setSort(nextSort);
        setPages(firstLemmyPage);
      }
    },
  };
  let footer;
  if (data && history.length > 1) {
    footer = pager;
  } else if (feedPage?.posts.length) {
    footer = (
      <View className="items-center justify-center gap-[12px] px-[16px] py-[56px]">
        <Image
          source={notFoundImage}
          contentFit="contain"
          style={{ height: 160, width: 192 }}
        />
        <Text
          className="font-sofiaProSoft text-[14px] sm:text-[16px]"
          style={muted}
        >
          You&apos;re all caught up!
        </Text>
      </View>
    );
  }
  const page = (
    <View className="flex-1" style={{ backgroundColor: theme.backgroundAlt }}>
      {header}
      {thread && community ? (
        <View
          className="flex-row items-center gap-[12px] border-b py-[8px] pl-[12px]"
          style={{ borderBottomColor: theme.cardBorder }}
        >
          <Pressable
            className="min-w-0 flex-1 active:opacity-70"
            accessibilityLabel={`Open ${community.title} on Lemmy`}
            accessibilityRole="link"
            onPress={handleOpenCommunity}
          >
            <Text
              className="font-sofiaProSoftBold text-[16px]"
              numberOfLines={1}
              style={foreground}
            >
              {community.title}
            </Text>
            <Text
              className="font-sofiaProSoft text-[12px]"
              numberOfLines={1}
              style={muted}
            >
              {community.handle}
            </Text>
          </Pressable>
          <VisitLemmyCommunity community={community} />
          <LemmySidebarButton onOpen={handleOpenSidebar} />
        </View>
      ) : null}
      {community ? (
        <View className="flex-1 flex-row">
          <LemmyReaderList
            listRef={listRef}
            discussion={discussion}
            failed={Boolean(result.error)}
            refetch={result.refetch}
            viewabilityConfig={PREVIEW_VIEWABILITY}
            onViewableItemsChanged={discussion ? undefined : handleViewable}
            extraData={visiblePosts}
            style={{ flex: 1 }}
            contentContainerStyle={{ paddingBottom }}
            data={feedPage?.posts ?? replies}
            keyExtractor={(item) =>
              "comment" in item ? item.comment.id : item.id
            }
            stickyHeader={
              discussion
                ? undefined
                : {
                    identity: (
                      <LemmyCompactHeader
                        community={community}
                        onPress={() =>
                          listRef.current?.scrollToOffset({
                            offset: 0,
                            animated: true,
                          })
                        }
                      />
                    ),
                    sorts: <LemmySortBar {...sortProps} />,
                  }
            }
            ListHeaderComponent={
              <View>
                {thread ? (
                  <>
                    <LemmyPostCard
                      communityHandle={community.handle}
                      post={thread.post}
                      matureCommunity={community.nsfw}
                      detail
                    />
                    <Text
                      className="font-sofiaProSoftBold border-t px-[16px] pt-[16px] pb-[8px] text-[18px]"
                      style={[foreground, { borderTopColor: theme.cardBorder }]}
                    >
                      Discussion on Lemmy
                    </Text>
                    {thread.partial ? (
                      <View className="flex-row items-center gap-3 px-4">
                        <Text
                          className="font-sofiaProSoft flex-1 text-sm"
                          style={muted}
                        >
                          Only part of this discussion is available. Open the
                          original for the full thread.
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
                  <LemmyCommunityHeader community={community} {...sortProps} />
                )}
              </View>
            }
            renderItem={({ item, index }) =>
              "comment" in item ? (
                <LemmyReply node={item} isLast={index === replies.length - 1} />
              ) : (
                <LemmyMatureNotice mature={item.nsfw && !community.nsfw}>
                  <LemmyPostCard
                    communityHandle={community.handle}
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
            ListFooterComponent={footer}
          />
          {wide ? (
            <ScrollView
              showsVerticalScrollIndicator={false}
              style={{ width: 320, flexGrow: 0, flexShrink: 0 }}
              contentContainerStyle={{ paddingBottom }}
            >
              <View className="gap-3 p-3">{cards}</View>
            </ScrollView>
          ) : null}
        </View>
      ) : (
        fallback
      )}
      <MobileBottomNav onHeightChange={setDockHeight} />
    </View>
  );
  if (!community) {
    return page;
  }
  return (
    <LemmyMatureNotice
      mature={community.nsfw || Boolean(thread?.post.nsfw)}
      key={result.scope}
      header={header}
    >
      <SidebarReveal
        placeholder={
          <CommunitySidebarPlaceholder
            side="right"
            onClose={() => handleCloseSidebar()}
          />
        }
        enabled={!wide}
        side="right"
        open={!wide && sidebarOpen}
        onOpenChange={setSidebarOpen}
        sidebar={
          <RightSidebarContent
            onClose={handleCloseSidebar}
            header={
              <Text
                accessibilityRole="header"
                className="font-sofiaProSoftBold min-w-0 flex-1 text-base"
                style={foreground}
              >
                Community details
              </Text>
            }
          >
            {cards}
          </RightSidebarContent>
        }
      >
        {page}
      </SidebarReveal>
    </LemmyMatureNotice>
  );
}

export { RouteErrorBoundary as ErrorBoundary } from "@/components/feedback/route-error-boundary";
