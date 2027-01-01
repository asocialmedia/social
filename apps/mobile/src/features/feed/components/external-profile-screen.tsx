import type { ExternalAuthor, ExternalPost } from "@asm/protocols/contracts";
import {
  authorFeedDisplay,
  externalProvider,
  mixedExternalPostSchema,
} from "@asm/protocols/discovery";
import { Redirect, useLocalSearchParams, useRouter } from "expo-router";
import { ArrowLeft, Share2 } from "lucide-react-native";
import { useCallback, useRef, useState } from "react";
import { FlatList, View } from "react-native";
import { GestureDetector } from "react-native-gesture-handler";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { z } from "zod";

import { PageBoundary } from "@/components/feedback/page-boundary";
import { usePullToRefresh } from "@/components/feedback/use-pull-to-refresh";
import { useSessionContext } from "@/features/auth/state/session";
import { beginExternalRead } from "@/features/feed/lib/external-action-order";
import {
  RailButton,
  RAIL_ICON_COLOR,
} from "@/features/gusts/components/rail-button";
import { externalProfileTarget } from "@/features/network/lib/external-target";
import { networkRequest } from "@/features/network/lib/network-api";
import { useNetworkSettings } from "@/features/network/state/use-network-settings";
import { useProtocolPages } from "@/features/network/state/use-protocol-pages";
import { seedProtocolResource } from "@/features/network/state/use-protocol-resource";
import { ProfileEmptyState } from "@/features/profile/components/profile-empty-state";
import { ProfileHeader } from "@/features/profile/components/profile-header";
import { ProfileSkeleton } from "@/features/profile/components/profile-skeleton";
import {
  ProfileTabStrip,
  usePinnedProfileTabs,
} from "@/features/profile/components/profile-tabs";
import { useProfileGestures } from "@/features/profile/components/use-profile-gestures";
import type { ProfileHeaderProfile } from "@/features/profile/lib/profile-view-model";
import { openExternalUrl } from "@/lib/interaction/open-url";
import { useConnectivity } from "@/lib/network/connectivity";
import { useAppTheme } from "@/theme";

import { readVisibleAuthorPage } from "../lib/author-page";
import { cachedExternalAuthor } from "../lib/external-cache";
import type { FeedPost } from "../lib/feed-types";
import { useExternalExclusions } from "../state/feed-source-store";
import {
  externalProfileKey,
  useBlueskyProfile,
} from "../state/use-bluesky-profile";
import { useExternalFollow } from "../state/use-external-follow";
import { BlueskyPostCard } from "./bluesky-post-card";
import { BlueskyWarning } from "./bluesky-warning";
import { FeedErrorState } from "./feed-error-state";
import { FeedSkeleton } from "./feed-skeleton";
import { ProfileShareSheet, ShareSheet } from "./share-sheet";

const pageSchema = z.object({
  cursor: z.string().nullable(),
  items: z.array(mixedExternalPostSchema).max(50),
});
const TABS = [
  { label: "Posts", value: "posts" },
  { label: "Replies", value: "replies" },
  { label: "Media", value: "media" },
] as const;

function authorProfile(
  author: ExternalAuthor,
  following: boolean
): ProfileHeaderProfile {
  return {
    _count: {
      followers: author.upstreamCounts.followers ?? 0,
      following: author.upstreamCounts.following ?? 0,
      posts: author.upstreamCounts.posts ?? 0,
    },
    aura: 0,
    avatarUrl: author.avatarUrl ?? null,
    badge: null,
    badges: [],
    bannerUrl: author.bannerUrl ?? null,
    bio: author.description ?? null,
    blueskyHandle: null,
    communityMemberships: [],
    createdAt: "",
    customDomain: null,
    customUrls: [],
    displayName: author.displayName,
    followers: [],
    githubUsername: null,
    id: author.id,
    isFollowing: following,
    linkedinUsername: null,
    redditUsername: null,
    twitterUsername: null,
    username: author.handle,
  };
}

export function ExternalProfileScreen() {
  const actor =
    externalProfileTarget(useLocalSearchParams().actor)?.params.actor ?? "";
  const { user } = useSessionContext();
  const offline = useConnectivity(
    (state) => state.offline && externalProvider(actor) === "mastodon"
  );
  if (!actor) {
    return <Redirect href="/" />;
  }
  return (
    <ExternalProfileContent
      key={JSON.stringify([actor, user?.id, offline])}
      actor={actor}
      offline={offline}
    />
  );
}
function ExternalProfileContent({
  actor,
  offline,
}: {
  actor: string;
  offline: boolean;
}) {
  const router = useRouter();
  const { theme } = useAppTheme();
  const insets = useSafeAreaInsets();
  const network = useNetworkSettings();
  const { user } = useSessionContext();
  const [tab, setTab] = useState<"posts" | "replies" | "media">("posts");
  const [sharingProfile, setSharingProfile] = useState(false);
  const [sharePost, setSharePost] = useState<FeedPost | null>(null);
  const cached = cachedExternalAuthor(actor);
  const profileKey = externalProfileKey(actor, user?.id);
  if (cached) {
    seedProtocolResource(profileKey, cached);
  }
  const profile = useBlueskyProfile(actor, !offline);
  const author =
    profile.error && externalProvider(actor) === "mastodon"
      ? undefined
      : profile.data;
  const follow = useExternalFollow(author?.id ?? actor, Boolean(author));
  const feed = useProtocolPages<ExternalPost, string>(
    `${externalProvider(actor)}-author-feed:${network.viewer}:${actor}:${tab}:${network.scope}`,
    (start, signal, previous) =>
      readVisibleAuthorPage(
        async (cursor) => {
          const params = new URLSearchParams({ actor, limit: "40", tab });
          if (cursor) {
            params.set("cursor", cursor);
          }
          const noteRead = beginExternalRead();
          const page = pageSchema.parse(
            await networkRequest(
              `/api/protocols/${externalProvider(actor)}/profile?${params}`,
              {
                signal,
              }
            )
          );
          for (const item of page.items) {
            noteRead(item);
          }
          return page;
        },
        start,
        previous,
        externalProvider(actor) === "mastodon" ? 1 : 3
      ),
    Boolean(actor && !offline && network.ready && (author || !profile.error))
  );
  const excluded = useExternalExclusions(network.viewer);
  const posts = [
    ...new Map(feed.items.map((post) => [post.id, post])).values(),
  ].filter(
    (post) =>
      !excluded.has(`post:${post.id}`) &&
      !excluded.has(`author:${post.author.id}`) &&
      (!post.boostedBy || !excluded.has(`author:${post.boostedBy.id}`))
  );
  const loading = network.ready ? feed.loading : !network.error;
  const error = network.ready ? feed.error : network.error;
  const display = authorFeedDisplay({
    tab,
    count: posts.length,
    failed: Boolean(error),
    loading: loading || feed.loadingMore,
    more: feed.hasMore,
  });
  const listRef = useRef<FlatList<ExternalPost>>(null);
  const selectTab = useCallback(
    (next: typeof tab) => {
      if (next !== tab) {
        listRef.current?.scrollToOffset({ offset: 0, animated: false });
        setTab(next);
      }
    },
    [tab]
  );
  const swipe = useCallback(
    (direction: -1 | 1) => {
      const next =
        TABS[TABS.findIndex((entry) => entry.value === tab) + direction];
      if (next && author) {
        selectTab(next.value);
      }
    },
    [author, selectTab, tab]
  );
  const [refreshing, setRefreshing] = useState(false);
  const pull = usePullToRefresh({
    failed: Boolean(error || profile.error),
    offsetTop: insets.top + 10,
    onRefresh: async () => {
      if (offline || !actor || refreshing) {
        return;
      }
      setRefreshing(true);
      await Promise.allSettled([
        profile.refetch(),
        network.ready ? feed.refresh() : network.refetch(),
      ]);
      setRefreshing(false);
    },
    refreshing,
    translucent: true,
    updatedMessage: "Profile updated",
  });
  const { outerGestures, renderScrollComponent } = useProfileGestures(
    pull,
    swipe
  );
  const { onScrollEndDrag: handleScrollEndDrag } = pull;
  const tabs = (
    <ProfileTabStrip
      tabs={TABS}
      active={tab}
      source={externalProvider(actor)}
      onChange={selectTab}
    />
  );
  const [tabsRestingY, setTabsRestingY] = useState<number | null>(null);
  const { handleScroll, pinnedTabs } = usePinnedProfileTabs(
    tab,
    tabsRestingY,
    insets.top > 0 ? insets.top + 6 : 14,
    author ? tabs : null
  );
  if (!offline && profile.loading && !author) {
    return <ProfileSkeleton tabs={tabs} source={externalProvider(actor)} />;
  }
  return (
    <GestureDetector gesture={outerGestures}>
      <View style={{ backgroundColor: theme.containerBg, flex: 1 }}>
        <BlueskyWarning key={actor} item={{ author }}>
          <FlatList
            ref={listRef}
            renderScrollComponent={renderScrollComponent}
            onScroll={(event) => {
              handleScroll(event);
              pull.onScroll(event);
            }}
            onScrollEndDrag={handleScrollEndDrag}
            scrollEventThrottle={16}
            showsVerticalScrollIndicator={false}
            data={author ? posts : []}
            keyExtractor={(post) => post.id}
            contentInsetAdjustmentBehavior="never"
            contentContainerStyle={{ paddingBottom: insets.bottom + 16 }}
            ListHeaderComponent={
              <View>
                {author ? (
                  <ProfileHeader
                    external={author}
                    profile={authorProfile(author, follow.following)}
                    canFollow={Boolean(user && !follow.failed)}
                    canMessage={false}
                    followPending={follow.pending}
                    isFollowing={follow.following}
                    isOwnProfile={false}
                    onFollow={() => {
                      void follow.toggle();
                    }}
                    onEdit={() => router.push("/settings")}
                    onMessage={() => {
                      void openExternalUrl(author.url);
                    }}
                  />
                ) : (
                  <View style={{ height: insets.top + 60 }} />
                )}
                {offline ? (
                  <ProfileEmptyState
                    media={false}
                    title="Profile unavailable offline"
                    description="Reconnect to load this Mastodon profile."
                  />
                ) : null}
                {!offline && (profile.error || !actor) ? (
                  <FeedErrorState
                    compact={Boolean(author)}
                    message="Couldn't load this profile."
                    retryLabel={actor ? "Retry profile" : "Go home"}
                    onRetry={() => {
                      if (actor) {
                        void profile.refetch();
                      } else {
                        router.replace("/");
                      }
                    }}
                  />
                ) : null}
                {user && follow.failed ? (
                  <FeedErrorState
                    compact
                    message="Couldn't check whether you follow this account."
                    onRetry={() => {
                      void follow.toggle();
                    }}
                  />
                ) : null}
                {author ? (
                  <View
                    onLayout={(event) =>
                      setTabsRestingY(event.nativeEvent.layout.y)
                    }
                  >
                    {tabs}
                  </View>
                ) : null}
                <View
                  pointerEvents="box-none"
                  className="absolute flex-row justify-between"
                  style={{
                    top: insets.top + 6,
                    left: insets.left + 12,
                    right: insets.right + 12,
                  }}
                >
                  <RailButton
                    accessibilityLabel="Go back"
                    size={40}
                    onPress={() =>
                      router.canGoBack() ? router.back() : router.replace("/")
                    }
                  >
                    <ArrowLeft color={RAIL_ICON_COLOR} size={20} />
                  </RailButton>
                  {author ? (
                    <RailButton
                      accessibilityLabel="Share profile"
                      size={40}
                      onPress={() => {
                        setSharingProfile(true);
                      }}
                    >
                      <Share2 color={RAIL_ICON_COLOR} size={20} />
                    </RailButton>
                  ) : null}
                </View>
              </View>
            }
            renderItem={({ item }) => (
              <BlueskyPostCard onShare={setSharePost} post={item} />
            )}
            ListEmptyComponent={
              author &&
              (display.kind === "loading" ||
                (display.kind === "empty" && feed.hasMore)) ? (
                <View>
                  {display.kind === "empty" && feed.hasMore ? (
                    <PageBoundary
                      onReach={() => {
                        void feed.fetchNext();
                      }}
                    />
                  ) : null}
                  <FeedSkeleton count={2} source={externalProvider(actor)} />
                </View>
              ) : undefined
            }
            onEndReachedThreshold={0.5}
            onEndReached={() => {
              if (
                author &&
                feed.hasMore &&
                (display.kind === "more" || display.kind === "empty")
              ) {
                void feed.fetchNext();
              }
            }}
            ListFooterComponent={
              author ? (
                <View className={feed.loadingMore ? undefined : "p-4"}>
                  {display.kind === "empty" && !feed.hasMore ? (
                    <View>
                      <ProfileEmptyState
                        media={tab === "media"}
                        title={display.title}
                        description={display.description}
                      />
                    </View>
                  ) : null}
                  {display.kind === "error" ? (
                    <FeedErrorState
                      compact={posts.length > 0}
                      message={
                        network.ready
                          ? display.message
                          : "Couldn't load network preferences."
                      }
                      onRetry={() => {
                        if (!network.ready) {
                          void network.refetch();
                          return;
                        }
                        void (feed.hasMore ? feed.fetchNext() : feed.refresh());
                      }}
                    />
                  ) : null}
                  {display.kind === "loading" &&
                  posts.length > 0 &&
                  feed.loadingMore ? (
                    <FeedSkeleton count={1} source={externalProvider(actor)} />
                  ) : null}
                  {display.kind === "more" ? (
                    <PageBoundary
                      key={tab}
                      onReach={() => {
                        void feed.fetchNext();
                      }}
                    />
                  ) : null}
                </View>
              ) : undefined
            }
          />
          {pull.loader}
          {pinnedTabs}
          {sharingProfile && author ? (
            <ProfileShareSheet
              profile={{
                actor: author.id,
                username: author.handle,
                displayName: author.displayName,
                avatarUrl: author.avatarUrl,
                bio: author.description,
              }}
              onClose={() => setSharingProfile(false)}
            />
          ) : null}
          <ShareSheet onClose={() => setSharePost(null)} post={sharePost} />
        </BlueskyWarning>
      </View>
    </GestureDetector>
  );
}
