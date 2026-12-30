import {
  isFeedPromotion,
  externalNetworkPostAllowed,
  externalNetworkPostRecommended,
} from "@asm/protocols/discovery";
import { useMemo } from "react";
import { StyleSheet, View } from "react-native";

import { PageBoundary } from "@/components/feedback/page-boundary";
import { networkRequest } from "@/features/network/lib/network-api";
import { useNetworkSettings } from "@/features/network/state/use-network-settings";
import { useProtocolPages } from "@/features/network/state/use-protocol-pages";
import { RelatedPostsHeader } from "@/features/post/components/related-posts-header";
import { useRelatedWindow } from "@/features/post/lib/use-related-window";
import { useAppTheme } from "@/theme";

import { incomingFeedRows } from "../lib/feed-rows";
import type { FeedPost } from "../lib/feed-types";
import { mixedFeedRows } from "../lib/mixed-feed-rows";
import { parseRelatedFeedPage } from "../lib/related-feed-page";
import { useExternalExclusions } from "../state/feed-source-store";
import { useBlueskyFeed } from "../state/use-bluesky-feed";
import { BlueskyPostCard } from "./bluesky-post-card";
import { FeedSkeleton } from "./feed-skeleton";
import { ManagedPostCard } from "./managed-post-card";
import { PostReadNotice } from "./post-read-notice";

export function ExternalRelatedFeed({
  excludePostId,
  excludeUri,
  visible = true,
}: {
  excludePostId?: string;
  excludeUri: string;
  visible?: boolean;
}) {
  const network = useNetworkSettings();
  const { theme } = useAppTheme();
  const mode = excludePostId ? "latest" : "personalized";
  const native = useProtocolPages<FeedPost, string>(
    `external-related:${mode}:${network.viewer}:${network.scope}:${network.locale}`,
    async (cursor: string | null, signal, previous) => {
      const params = new URLSearchParams({
        locale: network.locale,
        network: network.scope,
      });
      if (cursor) {
        params.set("cursor", cursor);
      }
      const payload: unknown = await networkRequest(
        `/api/posts/${mode === "latest" ? "latest" : "for-you"}?${params}`,
        { signal }
      );
      const page = parseRelatedFeedPage(payload);
      if (
        page.cursor &&
        previous.some((loaded) => loaded.cursor === page.cursor)
      ) {
        return { ...page, cursor: null };
      }
      return page;
    },
    network.ready
  );
  const external = useBlueskyFeed(mode, true, network.viewer, false, {
    mixed: true,
  });
  const excluded = useExternalExclusions(network.viewer);
  const rows = useMemo(
    () =>
      mixedFeedRows(
        incomingFeedRows(
          [
            ...new Map(
              native.items
                .filter(
                  (post) => post.id !== excludePostId && !isFeedPromotion(post)
                )
                .map((post) => [post.id, post])
            ).values(),
          ],
          new Set()
        ),
        external.pages
          .flatMap((page) => page.items)
          .filter(
            (post) =>
              post.id !== excludeUri &&
              !excluded.has(`post:${post.id}`) &&
              !excluded.has(`author:${post.author.id}`) &&
              (mode === "latest"
                ? externalNetworkPostAllowed(
                    post,
                    network.settings.preferences,
                    network.settings.topicScope
                  )
                : externalNetworkPostRecommended(
                    post,
                    network.settings.preferences,
                    undefined,
                    network.settings.topicScope
                  ))
          ),
        "all",
        mode === "latest"
      ),
    [
      mode,
      native.items,
      excluded,
      external.pages,
      excludePostId,
      excludeUri,
      network.settings.preferences,
      network.settings.topicScope,
    ]
  );
  const cards = useRelatedWindow(
    JSON.stringify([
      excludeUri,
      excludePostId,
      network.viewer,
      network.scope,
      network.locale,
    ]),
    rows
  );
  const loading = network.ready
    ? native.loading || external.status === "loading"
    : !network.error;
  const canLoadNative =
    native.hasMore && !native.loading && !native.loadingMore && !native.error;
  const canLoadExternal =
    external.hasMore &&
    external.status === "success" &&
    !external.loadingMore &&
    !external.sourceStatus;
  const failed = network.ready
    ? native.error || external.status === "error"
    : network.error;
  const loadMore = () => {
    if (!visible || !network.ready) {
      return;
    }
    cards.advance();
    if (cards.buffered) {
      return;
    }
    if (canLoadNative) {
      void native.fetchNext();
    }
    if (canLoadExternal) {
      void external.fetchNext();
    }
  };
  const retry = () => {
    if (!network.ready) {
      void network.refetch();
      return;
    }
    if (native.error) {
      void (native.hasMore ? native.fetchNext() : native.refresh());
    }
    if (external.status === "error") {
      void external.retry();
    }
  };
  if (!visible) {
    return null;
  }
  return (
    <View>
      <RelatedPostsHeader />
      {loading && !cards.rows.length ? (
        <FeedSkeleton count={1} source="all" />
      ) : null}
      {cards.rows.map((row) => (
        <View
          key={row.id}
          style={{
            borderTopColor: theme.cardBorder,
            borderTopWidth: StyleSheet.hairlineWidth,
          }}
        >
          {row.kind === "asm" ? (
            <ManagedPostCard
              post={row.value.post}
              hasThreadChild={row.value.hasThreadChild}
              hasThreadParent={row.value.hasThreadParent}
            />
          ) : (
            <BlueskyPostCard post={row.value} />
          )}
        </View>
      ))}
      {failed ? (
        <PostReadNotice
          title={
            rows.length
              ? "Some related posts couldn’t load"
              : "Related posts unavailable"
          }
          description="Try again to see more posts."
          onRetry={retry}
        />
      ) : null}
      {(native.loadingMore || external.loadingMore) && cards.rows.length > 0 ? (
        <FeedSkeleton count={1} source="all" />
      ) : null}
      {cards.buffered || canLoadNative || canLoadExternal ? (
        <PageBoundary
          key={JSON.stringify([
            cards.rows.length,
            native.items.length,
            external.pages.length,
            canLoadNative,
            canLoadExternal,
          ])}
          onReach={loadMore}
        />
      ) : null}
    </View>
  );
}
