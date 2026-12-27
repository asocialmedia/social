"use client";

import { externalProvider, authorFeedDisplay } from "@asm/protocols/discovery";
import { Button } from "@asm/ui/shadui/button";
import { Separator } from "@asm/ui/shadui/separator";
import noMediaImage from "@assets/general/nomedia.png";
import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { Fragment } from "react";

import { useSession } from "@/app/(main)/session-provider";
import { FeedErrorState } from "@/components/feeds/feed-error-state";
import InfiniteScrollContainer from "@/components/layouts/feed/infinite-scroll-container";
import FeedViewSkeleton from "@/components/layouts/skeletons/feed-view-skeleton";
import LoadMoreSkeleton from "@/components/layouts/skeletons/load-more-skeleton";
import EmptyFeedState from "@/components/profile/empty-feed-state";
import { useNetworkSettings } from "@/hooks/feed/use-network-settings";
import { FEED_QUERY_BEHAVIOR } from "@/lib/posts/feed-cache";
import { readAuthorFeedWindow } from "@/lib/protocols/read-author-feed";
import { readProtocolResource } from "@/lib/protocols/read-resource";

import { BlueskyPostCard } from "./bluesky-post-card";

export function ExternalAuthorFeed({
  actor,
  tab,
}: {
  actor: string;
  tab: "posts" | "replies" | "media";
}) {
  const { user } = useSession();
  const network = useNetworkSettings();
  const client = useQueryClient();
  const queryKey = [
    "bluesky-author-feed",
    actor,
    tab,
    user?.id ?? "guest",
    network.scope,
  ];
  const query = useInfiniteQuery({
    ...FEED_QUERY_BEHAVIOR,
    enabled: network.ready,
    getNextPageParam: (
      page: Awaited<ReturnType<typeof readAuthorFeedWindow>>
    ) => page.cursor ?? undefined,
    initialPageParam: null as string | null,
    maxPages: 20,
    queryFn: ({ pageParam, signal }) => {
      const current = client.getQueryData<{
        pages: Awaited<ReturnType<typeof readAuthorFeedWindow>>[];
        pageParams: (string | null)[];
      }>(queryKey);
      const index = current?.pageParams.indexOf(pageParam) ?? -1;
      const previous =
        index >= 0 ? current?.pages.slice(0, index) : current?.pages;
      const known = new Set(
        previous?.flatMap((page) => page.items.map((post) => post.id))
      );
      return readAuthorFeedWindow(
        async (cursor) => {
          const params = new URLSearchParams({ actor, limit: "40", tab });
          if (cursor) {
            params.set("cursor", cursor);
          }
          return await readProtocolResource(
            `/api/protocols/${externalProvider(actor)}/profile?${params}`,
            signal
          );
        },
        pageParam,
        known,
        externalProvider(actor) === "mastodon" ? 1 : 30
      );
    },
    queryKey,
    retry: false,
  });
  const posts = [
    ...new Map(
      query.data?.pages
        .flatMap((page) => page.items)
        .map((post) => [post.id, post])
    ).values(),
  ];
  const display = authorFeedDisplay({
    tab,
    count: posts.length,
    failed: query.isError,
    loading:
      query.isPending ||
      query.isFetchingNextPage ||
      (!posts.length && query.isFetching),
    more: query.hasNextPage,
  });
  const loadOlder = () => {
    if (query.hasNextPage && !query.isFetching) {
      void query.fetchNextPage({ cancelRefetch: false });
    }
  };
  const retry = () => {
    if (query.isFetchNextPageError) {
      loadOlder();
    } else {
      void query.refetch();
    }
  };
  const moreButton = (label: string) => (
    <Button
      className="mx-auto block"
      onClick={loadOlder}
      variant="premium-neutral"
    >
      {label}
    </Button>
  );
  if (display.kind === "empty") {
    return (
      <EmptyFeedState
        title={display.title}
        description={display.description}
        image={tab === "media" ? noMediaImage : undefined}
        action={display.action ? moreButton(display.action) : undefined}
      />
    );
  }
  if (!posts.length && display.kind === "loading") {
    return <FeedViewSkeleton />;
  }
  const automatic =
    display.kind === "more" && Boolean(query.data?.pages.at(-1)?.items.length);
  return (
    <InfiniteScrollContainer
      paused={!automatic}
      onBottomReached={() => {
        if (automatic) {
          loadOlder();
        }
      }}
    >
      {posts.map((post, index) => (
        <Fragment key={post.id}>
          {index > 0 ? <Separator className="bg-border/60" /> : null}
          <BlueskyPostCard post={post} />
        </Fragment>
      ))}
      {display.kind === "loading" ? <LoadMoreSkeleton /> : null}
      {display.kind === "error" ? (
        <FeedErrorState
          compact={posts.length > 0}
          message={display.message}
          isRetrying={query.isFetching}
          onRetry={retry}
        />
      ) : null}
      {display.kind === "more" ? (
        <div className="my-4">{moreButton(`Load more ${tab}`)}</div>
      ) : null}
    </InfiniteScrollContainer>
  );
}
