import {
  isFeedPromotion,
  externalNetworkPostAllowed,
  externalNetworkPostRecommended,
} from "@asm/protocols/discovery";
import { ChevronRight } from "lucide-react-native";
import { useEffect, useMemo } from "react";
import type { MutableRefObject } from "react";
import { StyleSheet, View, Text } from "react-native";

import { networkRequest } from "@/features/network/lib/network-api";
import { useNetworkSettings } from "@/features/network/state/use-network-settings";
import { useProtocolPages } from "@/features/network/state/use-protocol-pages";
import { useRelatedWindow } from "@/features/post/lib/use-related-window";
import { SettingsButton } from "@/features/settings/components/settings-ui";
import { useAppTheme } from "@/theme";

import { incomingFeedRows } from "../lib/feed-rows";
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
  loadMoreRef,
  onViewAll,
  combinedRetry,
  retryRef,
}: {
  excludePostId?: string;
  excludeUri: string;
  combinedRetry: boolean;
  retryRef: MutableRefObject<(() => void) | null>;
  onViewAll: () => void;
  loadMoreRef: MutableRefObject<(() => void) | null>;
}) {
  const network = useNetworkSettings();
  const { theme } = useAppTheme();
  const mode = excludePostId ? "latest" : "personalized";
  const native = useProtocolPages(
    `external-related:${mode}:${network.viewer}:${network.scope}:${network.locale}`,
    async (cursor: string | null, signal) => {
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
      return parseRelatedFeedPage(payload);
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
  const loading = native.loading || external.status === "loading";
  const loadMore = () => {
    if (loading || native.loadingMore || external.loadingMore) {
      return;
    }
    cards.advance();
    if (cards.buffered) {
      return;
    }
    if (native.hasMore && !native.error) {
      void native.fetchNext();
    }
    if (external.hasMore && external.status !== "error") {
      void external.fetchNext();
    }
  };
  const retry = () => {
    if (native.error) {
      void native.refresh();
    }
    if (external.status === "error") {
      void external.refresh();
    }
  };
  useEffect(() => {
    retryRef.current = retry;
    loadMoreRef.current = loadMore;
    return () => {
      retryRef.current = null;
      loadMoreRef.current = null;
    };
  });
  if (loading) {
    return <FeedSkeleton count={2} source="all" />;
  }
  return (
    <View>
      {rows.length > 0 ? (
        <View className="flex-row items-center justify-between gap-3 px-4 py-3">
          <Text
            accessibilityRole="header"
            className="flex-1"
            style={{
              fontFamily: "SofiaProBold",
              fontSize: 17,
              color: theme.inputText,
            }}
          >
            More posts
          </Text>
          <SettingsButton
            size="sm"
            tone="gray"
            label="View all"
            trailingIcon={ChevronRight}
            onPress={onViewAll}
          />
        </View>
      ) : null}
      {cards.rows.map((row) => (
        <View
          key={row.id}
          style={{
            borderBottomColor: theme.cardBorder,
            borderBottomWidth: StyleSheet.hairlineWidth,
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
      {native.loadingMore || external.loadingMore ? (
        <FeedSkeleton count={1} source="all" />
      ) : null}
      {!combinedRetry && (native.error || external.status === "error") ? (
        <PostReadNotice
          title="Related posts unavailable"
          description="Try again to see more posts."
          onRetry={retry}
        />
      ) : null}
      {cards.buffered ||
      (!native.error &&
        external.status !== "error" &&
        (native.hasMore || external.hasMore)) ? (
        <SettingsButton
          label="Load more posts"
          tone="gray"
          onPress={loadMore}
        />
      ) : null}
    </View>
  );
}
