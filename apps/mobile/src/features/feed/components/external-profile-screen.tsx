import type { ExternalAuthor, ExternalPost } from "@asm/protocols/contracts";
import {
  authorFeedDisplay,
  mastodonAuthorSchema,
  externalProvider,
  externalAuthorSchema,
  mixedExternalPostSchema,
} from "@asm/protocols/discovery";
import { useLocalSearchParams, useRouter } from "expo-router";
import { ArrowLeft, Share2 } from "lucide-react-native";
import { useState } from "react";
import { FlatList, View, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { z } from "zod";

import { Spinner3D } from "@/components/feedback/spinner-3d";
import { useSessionContext } from "@/features/auth/state/session";
import {
  RailButton,
  RAIL_ICON_COLOR,
} from "@/features/gusts/components/rail-button";
import { networkRequest } from "@/features/network/lib/network-api";
import { useNetworkSettings } from "@/features/network/state/use-network-settings";
import { useProtocolPages } from "@/features/network/state/use-protocol-pages";
import {
  seedProtocolResource,
  useProtocolResource,
} from "@/features/network/state/use-protocol-resource";
import { ProfileEmptyState } from "@/features/profile/components/profile-empty-state";
import { ProfileHeader } from "@/features/profile/components/profile-header";
import { externalProfileLayout } from "@/features/profile/lib/external-profile-layout";
import type { ProfileHeaderProfile } from "@/features/profile/lib/profile-view-model";
import { SettingsButton } from "@/features/settings/components/settings-ui";
import { openExternalUrl } from "@/lib/interaction/open-url";
import { useConnectivity } from "@/lib/network/connectivity";
import { useAppTheme } from "@/theme";

import { readVisibleAuthorPage } from "../lib/author-page";
import { cachedExternalAuthor } from "../lib/external-cache";
import type { FeedPost } from "../lib/feed-types";
import { useExternalExclusions } from "../state/feed-source-store";
import { externalProfileKey } from "../state/use-bluesky-profile";
import { useExternalFollow } from "../state/use-external-follow";
import { BlueskyPostCard } from "./bluesky-post-card";
import { BlueskyWarning } from "./bluesky-warning";
import { FeedErrorState } from "./feed-error-state";
import { FeedSkeleton } from "./feed-skeleton";
import { FeedTabs } from "./feed-tabs";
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
  const params = useLocalSearchParams<{ actor?: string }>();
  const actor = params.actor ?? "";
  const { user } = useSessionContext();
  const offline = useConnectivity(
    (state) => state.offline && externalProvider(actor) === "mastodon"
  );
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
  const { width, fontScale } = useWindowDimensions();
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
  const profile = useProtocolResource(
    profileKey,
    async (signal) =>
      (externalProvider(actor) === "mastodon"
        ? mastodonAuthorSchema
        : externalAuthorSchema
      ).parse(
        await networkRequest(
          `/api/protocols/${externalProvider(actor)}/profile?${new URLSearchParams({ actor })}`,
          { signal }
        )
      ),
    Boolean(actor) && !offline
  );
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
          return pageSchema.parse(
            await networkRequest(
              `/api/protocols/${externalProvider(actor)}/profile?${params}`,
              {
                signal,
              }
            )
          );
        },
        start,
        previous,
        externalProvider(actor) === "mastodon" ? 1 : 3
      ),
    Boolean(author && network.ready)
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
  const { scrollTabs } = externalProfileLayout(width, fontScale, Boolean(user));
  const loading = network.ready ? feed.loading : !network.error;
  const error = network.ready ? feed.error : network.error;
  const display = authorFeedDisplay({
    tab,
    count: posts.length,
    failed: Boolean(error),
    loading: loading || feed.loadingMore,
    more: feed.hasMore,
  });
  return (
    <View style={{ backgroundColor: theme.containerBg, flex: 1 }}>
      <BlueskyWarning key={actor} item={{ author }}>
        <FlatList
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
                <View
                  style={{
                    height: 128 + insets.top,
                    backgroundColor: theme.dividerLine,
                    marginBottom: 56,
                  }}
                >
                  <View
                    className="absolute -bottom-14 left-4 rounded-2xl border-4"
                    style={{
                      height: 104,
                      width: 104,
                      borderColor: theme.containerBg,
                      backgroundColor: theme.dividerLine,
                    }}
                  />
                </View>
              )}
              {profile.loading && !author ? <Spinner3D size={24} /> : null}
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
                <FeedTabs
                  tabs={TABS}
                  active={tab}
                  indicatorColors={
                    author.source === "mastodon"
                      ? ["#6364ff", "#563acc"]
                      : undefined
                  }
                  fill={!scrollTabs}
                  scrollable={scrollTabs}
                  onChange={setTab}
                />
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
            author && display.kind === "loading" ? (
              <FeedSkeleton count={2} source={externalProvider(actor)} />
            ) : undefined
          }
          onEndReachedThreshold={0.5}
          onEndReached={() => {
            if (
              posts.length &&
              display.kind === "more" &&
              feed.lastPageHasItems
            ) {
              void feed.fetchNext();
            }
          }}
          ListFooterComponent={
            author ? (
              <View className="p-4">
                {display.kind === "empty" ? (
                  <View>
                    <ProfileEmptyState
                      media={tab === "media"}
                      title={display.title}
                      description={display.description}
                    />
                    {display.action ? (
                      <SettingsButton
                        label={display.action}
                        tone="gray"
                        onPress={() => {
                          void feed.fetchNext();
                        }}
                      />
                    ) : null}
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
                  <Spinner3D size={24} />
                ) : null}
                {display.kind === "more" ? (
                  <SettingsButton
                    label={`Load more ${tab}`}
                    tone="gray"
                    onPress={() => {
                      void feed.fetchNext();
                    }}
                  />
                ) : null}
              </View>
            ) : undefined
          }
        />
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
  );
}
