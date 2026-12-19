import type { ExternalAuthor, ExternalPost } from "@asm/protocols/contracts";
import {
  externalAuthorSchema,
  externalPostSchema,
} from "@asm/protocols/discovery";
import { useLocalSearchParams, useRouter } from "expo-router";
import { ArrowLeft, Share2 } from "lucide-react-native";
import { useState } from "react";
import { FlatList, Share, Text, View, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { z } from "zod";

import { Spinner3D } from "@/components/feedback/spinner-3d";
import { toast } from "@/components/feedback/toast";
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
import { ProfileHeader } from "@/features/profile/components/profile-header";
import { externalProfileLayout } from "@/features/profile/lib/external-profile-layout";
import type { ProfileHeaderProfile } from "@/features/profile/lib/profile-view-model";
import { SettingsButton } from "@/features/settings/components/settings-ui";
import { openExternalUrl } from "@/lib/interaction/open-url";
import { PROD_API_URL } from "@/lib/network/api-base";
import { useAppTheme } from "@/theme";

import { readVisibleAuthorPage } from "../lib/author-page";
import { cachedExternalAuthor } from "../lib/external-cache";
import type { FeedPost } from "../lib/feed-types";
import { useExternalFollow } from "../state/use-external-follow";
import { BlueskyPostCard } from "./bluesky-post-card";
import { FeedErrorState } from "./feed-error-state";
import { FeedSkeleton } from "./feed-skeleton";
import { FeedTabs } from "./feed-tabs";
import { ShareSheet } from "./share-sheet";

const pageSchema = z.object({
  cursor: z.string().nullable(),
  items: z.array(externalPostSchema).max(50),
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
  return <ExternalProfileContent key={actor} actor={actor} />;
}
function ExternalProfileContent({ actor }: { actor: string }) {
  const router = useRouter();
  const { theme } = useAppTheme();
  const insets = useSafeAreaInsets();
  const { width, fontScale } = useWindowDimensions();
  const network = useNetworkSettings();
  const { user } = useSessionContext();
  const [tab, setTab] = useState<"posts" | "replies" | "media">("posts");
  const [sharePost, setSharePost] = useState<FeedPost | null>(null);
  const cached = cachedExternalAuthor(actor);
  const profileKey = `bluesky-profile:${actor}`;
  if (cached) {
    seedProtocolResource(profileKey, cached);
  }
  const profile = useProtocolResource(
    profileKey,
    async (signal) =>
      externalAuthorSchema.parse(
        await networkRequest(
          `/api/protocols/bluesky/profile?${new URLSearchParams({ actor })}`,
          { signal }
        )
      ),
    Boolean(actor)
  );
  const author = profile.data;
  const follow = useExternalFollow(author?.id ?? actor, Boolean(author));
  const feed = useProtocolPages<ExternalPost, string>(
    `bluesky-author-feed:${network.viewer}:${actor}:${tab}:${network.scope}`,
    (start, signal, previous) =>
      readVisibleAuthorPage(
        async (cursor) => {
          const params = new URLSearchParams({ actor, limit: "40", tab });
          if (cursor) {
            params.set("cursor", cursor);
          }
          return pageSchema.parse(
            await networkRequest(`/api/protocols/bluesky/profile?${params}`, {
              signal,
            })
          );
        },
        start,
        previous
      ),
    Boolean(author && network.ready)
  );
  const posts = [
    ...new Map(feed.items.map((post) => [post.id, post])).values(),
  ];
  const { scrollTabs } = externalProfileLayout(width, fontScale, Boolean(user));
  const loading = network.ready ? feed.loading : !network.error;
  const error = network.ready ? feed.error : network.error;
  const shareProfile = async () => {
    if (!author) {
      return;
    }
    const url = `${PROD_API_URL}/network/bluesky/profile?actor=${encodeURIComponent(author.id)}`;
    try {
      await Share.share({
        message: `@${author.handle} on asocialmedia ${url}`,
        url,
      });
    } catch {
      toast({ title: "Couldn't share profile", variant: "destructive" });
    }
  };
  return (
    <View style={{ backgroundColor: theme.containerBg, flex: 1 }}>
      <FlatList
        showsVerticalScrollIndicator={false}
        data={posts}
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
            {profile.error || !actor ? (
              <FeedErrorState
                compact={Boolean(author)}
                message="Couldn't load this Bluesky profile."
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
                    void shareProfile();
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
          <>
            {author && !error && loading ? (
              <FeedSkeleton count={2} source="bluesky" />
            ) : null}
            {author && !error && !loading && !feed.hasMore ? (
              <Text
                className="p-6 text-center"
                style={{ color: theme.dividerText, fontFamily: "SofiaProMed" }}
              >
                No {tab} to show.
              </Text>
            ) : null}
          </>
        }
        onEndReachedThreshold={0.5}
        onEndReached={() => {
          if (
            posts.length &&
            feed.hasMore &&
            !loading &&
            !feed.loadingMore &&
            !error
          ) {
            void feed.fetchNext();
          }
        }}
        ListFooterComponent={
          author ? (
            <View className="p-4">
              {error ? (
                <FeedErrorState
                  compact={posts.length > 0}
                  message={
                    network.ready
                      ? `Couldn't load ${tab}.`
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
              {!error && feed.loadingMore ? <Spinner3D size={24} /> : null}
              {!error && !feed.loadingMore && feed.hasMore ? (
                <SettingsButton
                  label={posts.length ? "Load more" : `Check older ${tab}`}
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
      <ShareSheet onClose={() => setSharePost(null)} post={sharePost} />
    </View>
  );
}
