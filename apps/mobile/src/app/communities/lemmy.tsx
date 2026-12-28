import { lemmyReplyTree } from "@asm/protocols/contracts";
import type {
  LemmyPost,
  LemmySort,
  LemmyReplyNode,
} from "@asm/protocols/contracts";
import { Redirect, useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { FlatList, ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Spinner3D } from "@/components/feedback/spinner-3d";
import { useSessionContext } from "@/features/auth/state/session";
import { LemmyCommunityHeader } from "@/features/communities/components/lemmy-community-card";
import { LemmyMatureNotice } from "@/features/communities/components/lemmy-content";
import {
  LemmyPostCard,
  LemmyReply,
} from "@/features/communities/components/lemmy-post";
import {
  LemmySidebarCards,
  LemmySidebarButton,
  useLemmySidebar,
} from "@/features/communities/components/lemmy-sidebar";
import { useLemmy } from "@/features/communities/state/use-lemmy";
import { FeedErrorState } from "@/features/feed/components/feed-error-state";
import { MobileBottomNav } from "@/features/home/components/mobile-bottom-nav";
import { MobileHeader } from "@/features/home/components/mobile-header";
import { useUnreadNotificationCount } from "@/features/notifications/state/use-unread-count";
import { SettingsButton } from "@/features/settings/components/settings-ui";
import { bottomDockPadding } from "@/lib/layout/bottom-dock-layout";
import { LIST_VIRTUALIZATION_PROPS } from "@/lib/layout/list-virtualization";
import { SHOWS_SCROLL_INDICATOR } from "@/lib/layout/scroll-indicator";
import { useAppTheme } from "@/theme";

export default function LemmyRoute() {
  const { community, post } = useLocalSearchParams<{
    community?: string;
    post?: string;
  }>();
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
      key={`${post ? "post" : "community"}:${target}`}
      target={target}
      discussion={Boolean(post)}
    />
  );
}

function LemmyReader({
  target,
  discussion,
}: {
  target: string;
  discussion: boolean;
}) {
  const { theme } = useAppTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { user } = useSessionContext();
  const unreadCount = useUnreadNotificationCount(
    user?.id ?? null,
    Boolean(user)
  );
  const [dockHeight, setDockHeight] = useState(56);
  const [sort, setSort] = useState<LemmySort>("active");
  const [cursors, setCursors] = useState<string[]>([]);
  const cursor = cursors.at(-1);
  const result = useLemmy(
    discussion
      ? { kind: "discussion", post: target }
      : { kind: "feed", community: target, sort, cursor }
  );
  const data = result.data && "community" in result.data ? result.data : null;
  const thread = data && "post" in data ? data : undefined;
  const replies = thread ? lemmyReplyTree(thread.comments) : [];
  const sidebar = useLemmySidebar();
  const paddingBottom = bottomDockPadding({
    bottomInset: insets.bottom,
    dockHeight,
  });
  const next = data && "nextCursor" in data ? data.nextCursor : null;
  function back() {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace("/communities");
    }
  }
  const muted = { color: theme.dividerText };
  const foreground = { color: theme.inputText };
  const fallback = result.loading ? (
    <View className="flex-1 items-center justify-center">
      <Spinner3D size={36} />
    </View>
  ) : (
    <View className="flex-1 items-center justify-center">
      <FeedErrorState
        compact
        message={
          result.error
            ? "Lemmy is unavailable right now."
            : "This content is unavailable."
        }
        onRetry={() => {
          void result.refetch();
        }}
      />
      {cursor ? (
        <SettingsButton
          label="Previous page"
          tone="gray"
          onPress={() => setCursors(cursors.slice(0, -1))}
        />
      ) : null}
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
              {...LIST_VIRTUALIZATION_PROPS}
              style={{ flex: 1 }}
              showsVerticalScrollIndicator={SHOWS_SCROLL_INDICATOR}
              contentContainerStyle={{ paddingBottom }}
              data={"posts" in data ? data.posts : replies}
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
                        setSort(nextSort);
                        setCursors([]);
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
              ListFooterComponent={
                <View className="flex-row flex-wrap justify-between gap-3 p-4">
                  {cursor ? (
                    <SettingsButton
                      label="Previous"
                      tone="gray"
                      onPress={() => setCursors(cursors.slice(0, -1))}
                    />
                  ) : null}
                  {next && !cursors.includes(next) ? (
                    <SettingsButton
                      label="Next page"
                      onPress={() => setCursors([...cursors, next])}
                    />
                  ) : null}
                </View>
              }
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
