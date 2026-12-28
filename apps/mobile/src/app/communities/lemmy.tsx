import type {
  LemmyComment,
  LemmyPost,
  LemmySort,
} from "@asm/protocols/contracts";
import { Redirect, useLocalSearchParams, useRouter } from "expo-router";
import { ArrowLeft } from "lucide-react-native";
import { useState } from "react";
import { FlatList, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Spinner3D } from "@/components/feedback/spinner-3d";
import { IconButton3D } from "@/components/surface/icon-button-3d";
import { LemmyCommunityCard } from "@/features/communities/components/lemmy-community-card";
import { LemmyMatureNotice } from "@/features/communities/components/lemmy-content";
import {
  LemmyPostCard,
  LemmyReply,
} from "@/features/communities/components/lemmy-post";
import { useLemmy } from "@/features/communities/state/use-lemmy";
import { FeedErrorState } from "@/features/feed/components/feed-error-state";
import { FeedTabs } from "@/features/feed/components/feed-tabs";
import { SettingsButton } from "@/features/settings/components/settings-ui";
import { LIST_VIRTUALIZATION_PROPS } from "@/lib/layout/list-virtualization";
import { SHOWS_SCROLL_INDICATOR } from "@/lib/layout/scroll-indicator";
import { useAppTheme } from "@/theme";

const SORTS = [
  { label: "Active", value: "active" },
  { label: "Hot", value: "hot" },
  { label: "New", value: "new" },
  { label: "Top", value: "top" },
] as const;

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
    <View
      className="flex-1"
      style={{ backgroundColor: theme.backgroundAlt, paddingTop: insets.top }}
    >
      <View
        className="flex-row items-center gap-3 border-b px-4 py-3"
        style={{ borderColor: theme.cardBorder }}
      >
        <IconButton3D
          icon={ArrowLeft}
          accessibilityLabel="Go back"
          onPress={back}
          size={36}
        />
        <View className="flex-1">
          <Text
            className="font-sofiaProSoftBold text-base"
            style={foreground}
            numberOfLines={1}
          >
            {discussion ? "Discussion" : (data?.community.title ?? "Community")}
          </Text>
          <Text className="font-sofiaProSoft text-xs" style={muted}>
            Lemmy · Read-only
          </Text>
        </View>
      </View>
      {data ? (
        <LemmyMatureNotice
          mature={data.community.nsfw || Boolean(thread?.post.nsfw)}
          key={result.scope}
        >
          <FlatList<LemmyPost | LemmyComment>
            {...LIST_VIRTUALIZATION_PROPS}
            showsVerticalScrollIndicator={SHOWS_SCROLL_INDICATOR}
            contentContainerStyle={{
              padding: 16,
              paddingBottom: insets.bottom + 32,
              gap: 12,
            }}
            data={"posts" in data ? data.posts : data.comments}
            keyExtractor={(item) => item.id}
            ListHeaderComponent={
              <View className="gap-3">
                {thread ? (
                  <>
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
                    <LemmyPostCard
                      post={thread.post}
                      matureCommunity={data.community.nsfw}
                      detail
                    />
                    <Text
                      className="font-sofiaProSoftBold text-base"
                      style={foreground}
                    >
                      Discussion on Lemmy
                    </Text>
                    {thread.partial ? (
                      <View className="flex-row items-center gap-3">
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
                  <>
                    <LemmyCommunityCard community={data.community} detail />
                    <FeedTabs<LemmySort>
                      active={sort}
                      tabs={SORTS}
                      fill
                      onChange={(nextSort) => {
                        setSort(nextSort);
                        setCursors([]);
                      }}
                    />
                  </>
                )}
              </View>
            }
            renderItem={({ item }) =>
              "depth" in item ? (
                <LemmyReply comment={item} />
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
              <View className="flex-row flex-wrap justify-between gap-3">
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
        </LemmyMatureNotice>
      ) : (
        fallback
      )}
    </View>
  );
}

export { RouteErrorBoundary as ErrorBoundary } from "@/components/feedback/route-error-boundary";
