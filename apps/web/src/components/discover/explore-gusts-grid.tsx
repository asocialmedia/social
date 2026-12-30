"use client";

import type { PostsPage } from "@asm/db";
import { Button } from "@asm/ui/shadui/button";
import noMediaImage from "@assets/general/nomedia.png";
import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import Image from "next/image";
import React, { useCallback, useMemo } from "react";

import { useSession } from "@/app/(main)/session-provider";
import { FeedErrorState } from "@/components/feeds/feed-error-state";
import InfiniteScrollContainer from "@/components/layouts/feed/infinite-scroll-container";
import Spinner3D from "@/components/layouts/feedback/spinner-3d";
import { useBlueskyFeed } from "@/components/protocols/use-bluesky-feed";
import { RecommendationTracker } from "@/components/recommendations/recommendation-tracker";
import { useRequireAuth } from "@/hooks/auth/use-require-auth";
import { useFeedRecovery } from "@/hooks/feed/use-feed-recovery";
import { useNetworkSettings } from "@/hooks/feed/use-network-settings";
import kyInstance from "@/lib/ky";
import { feedContinuationDelay } from "@/lib/posts/feed-pagination";
import { networkPostRecommended } from "@/lib/posts/network-content-policy";
import { readFeedPage } from "@/lib/posts/read-feed-page";
import { mixExplorePosts } from "@/lib/recommendations/mix-explore";

import { ExploreGustTile } from "./explore-gust-tile";
import { ExploreGustsSkeleton } from "./explore-gusts-skeleton";
import { ExploreMasonry } from "./explore-masonry";
import { ExploreNetworkPost } from "./explore-network-cards";

export const ExploreGustsGrid: React.FC = () => {
  const { user } = useSession();
  const client = useQueryClient();
  const { goToLogin } = useRequireAuth();
  const network = useNetworkSettings();
  const remote = useBlueskyFeed(
    "personalized",
    true,
    user?.id ?? "guest",
    "video",
    false,
    "explore",
    true
  );

  const queryKey = ["explore-gusts-grid", user?.id ?? "guest", network.scope];
  const {
    data,
    fetchNextPage,
    hasNextPage,
    isFetching,
    isFetchingNextPage,
    status,
    refetch,
    dataUpdatedAt,
  } = useInfiniteQuery({
    enabled: network.ready,
    getNextPageParam: (lastPage: PostsPage) => lastPage.nextCursor,
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) => {
      const current = client.getQueryData<{ pages: PostsPage[] }>(queryKey);
      return readFeedPage<PostsPage>(
        (cursor) =>
          kyInstance.get("/api/gusts", {
            searchParams: {
              ...(cursor ? { cursor } : {}),
              excludeModerated: "1",
              mode: "personalized",
              network: "1",
              profile: network.settings.preferences.activeProfileId,
              surface: "explore",
              take: "12",
            },
            signal,
            throwHttpErrors: false,
          }),
        pageParam,
        new Set(
          current?.pages.flatMap((page) => page.posts.map((post) => post.id))
        )
      );
    },
    queryKey,
    refetchOnWindowFocus: false,
    staleTime: Infinity,
  });

  useFeedRecovery({
    enabled: Boolean(data) && Boolean(hasNextPage),
    failed: status === "error",
    fetching: isFetching,
    resetKey: JSON.stringify(queryKey),
    retry: () => fetchNextPage({ cancelRefetch: false }),
    updatedAt: dataUpdatedAt,
  });
  const posts = useMemo(
    () =>
      (data?.pages.flatMap((page) => page.posts) || []).filter((post) =>
        networkPostRecommended(
          post,
          network.settings.preferences,
          network.settings.topicScope
        )
      ),
    [data?.pages, network.settings]
  );

  const externalPosts = useMemo(
    () =>
      remote.data?.pages
        .flatMap((page) => page.items)
        .filter((post) => post.media.some((media) => media.type === "video")) ??
      [],
    [remote.data]
  );
  const mixed = useMemo(
    () => mixExplorePosts(posts, externalPosts),
    [posts, externalPosts]
  );
  const visibleIds = useMemo(
    () => ({
      asm: new Set(posts.map((post) => post.id)),
      bluesky: new Set(externalPosts.map((post) => post.id)),
    }),
    [posts, externalPosts]
  );

  const handleBottomReached = useCallback(
    (manual = false) => {
      if (hasNextPage && !isFetching && (manual || status !== "error")) {
        void fetchNextPage({ cancelRefetch: false });
      }
      if (
        remote.hasNextPage &&
        !remote.isFetching &&
        (manual || !remote.isError)
      ) {
        void remote.fetchNextPage({ cancelRefetch: false });
      }
    },
    [fetchNextPage, hasNextPage, isFetching, remote, status]
  );

  const handleCreateGust = useCallback(() => {
    if (!user) {
      goToLogin();
      return;
    }
    window.location.href = "/gusts?create=true";
  }, [goToLogin, user]);

  const manualContinuation =
    (hasNextPage || remote.hasNextPage) &&
    (status === "error" || remote.isError) &&
    !isFetching &&
    !remote.isFetching ? (
      <div className="flex justify-center p-4">
        <Button variant="premium" onClick={() => handleBottomReached(true)}>
          Load more Gusts
        </Button>
      </div>
    ) : null;

  if (!network.ready && network.isError) {
    return (
      <FeedErrorState
        message="We couldn’t load your feed preferences. Please try again."
        onRetry={() => {
          void network.refetch();
        }}
        isRetrying={network.isFetching}
      />
    );
  }

  if ((status === "pending" || remote.isPending) && !mixed.length) {
    return <ExploreGustsSkeleton count={8} />;
  }

  if ((status === "error" || remote.isError) && !mixed.length) {
    return (
      <div>
        <FeedErrorState
          message="Couldn’t load Gusts right now. Please try again."
          onRetry={() => {
            void refetch();
            void remote.refetch();
          }}
        />
        {manualContinuation}
      </div>
    );
  }

  if (
    mixed.length === 0 &&
    !remote.isPending &&
    !hasNextPage &&
    !remote.hasNextPage
  ) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 px-4 py-16 text-center">
        <Image
          alt="No Gusts"
          className="size-32 rounded-full object-contain opacity-80"
          draggable={false}
          height={128}
          src={noMediaImage}
          width={128}
        />
        <h3 className="text-foreground text-lg font-bold">No Gusts yet</h3>
        <p className="text-muted-foreground max-w-xs text-sm">
          Explore short-form video clips or share your own high-energy video
          with the community!
        </p>
        {remote.isError ? (
          <Button
            variant="premium"
            onClick={() => {
              void remote.refetch();
            }}
          >
            Retry Bluesky videos
          </Button>
        ) : null}
        <Button className="mt-2" onClick={handleCreateGust} variant="premium">
          <Plus className="mr-1.5 size-4" />
          Create the First Gust
        </Button>
      </div>
    );
  }

  return (
    <div className="relative">
      <InfiniteScrollContainer
        continuationDelay={Math.max(
          hasNextPage
            ? feedContinuationDelay(
                data?.pages,
                (page) => page.posts,
                visibleIds.asm
              )
            : 0,
          remote.hasNextPage
            ? feedContinuationDelay(
                remote.data?.pages,
                (page) => page.items,
                visibleIds.bluesky
              )
            : 0
        )}
        onBottomReached={handleBottomReached}
        prefetchDistance={3000}
      >
        <div className="p-4">
          <ExploreMasonry
            loading={isFetchingNextPage || remote.isFetching}
            scope={`${user?.id ?? "guest"}:${network.scope}`}
          >
            {mixed.map((entry) =>
              entry.source === "asm" ? (
                <RecommendationTracker
                  key={`asm:${entry.post.id}`}
                  postId={entry.post.id}
                  networkSource="asm"
                  networkToken={entry.post.networkRecommendationToken}
                >
                  <ExploreGustTile entry={entry} grid />
                </RecommendationTracker>
              ) : (
                <ExploreNetworkPost
                  key={`${entry.source}:${entry.post.id}`}
                  post={entry.post}
                  gust
                />
              )
            )}
          </ExploreMasonry>
        </div>
        {remote.isError || status === "error" ? (
          <FeedErrorState
            compact
            message="Some Gusts couldn’t load. Please try again in a moment."
            onRetry={() => {
              if (remote.isError) {
                if (remote.hasNextPage) {
                  void remote.fetchNextPage({ cancelRefetch: false });
                } else {
                  void remote.refetch();
                }
              }
              if (status === "error") {
                void refetch();
              }
            }}
            isRetrying={isFetching || remote.isFetching}
          />
        ) : null}
        {isFetchingNextPage || remote.isFetching ? (
          <div className="flex justify-center py-6">
            <Spinner3D className="size-6" />
          </div>
        ) : null}
        {manualContinuation}
      </InfiniteScrollContainer>
    </div>
  );
};
