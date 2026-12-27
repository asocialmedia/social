"use client";

import type { ExternalPost } from "@asm/protocols/contracts";
import { memo, useMemo } from "react";

import PostCard from "@/components/home/feedview/post-card";
import { RecommendationTracker } from "@/components/recommendations/recommendation-tracker";
import { externalPostView } from "@/lib/posts/presentation";

import { MastodonPost } from "./mastodon-post";

export { BlueskyIcon } from "./bluesky-icon";

export const BlueskyPostCard = memo(
  ({
    post,
    detail = false,
    isJoined = true,
    exposureFeed,
  }: {
    post: ExternalPost;
    detail?: boolean;
    isJoined?: boolean;
    exposureFeed?: string;
  }) => {
    const presentation = useMemo(
      () => (post.source === "mastodon" ? null : externalPostView(post)),
      [post]
    );
    return (
      <RecommendationTracker
        exposureFeed={exposureFeed}
        networkSource={post.source}
        networkToken={post.networkRecommendationToken}
        postId={post.id}
      >
        {presentation ? (
          <PostCard detail={detail} isJoined={isJoined} post={presentation} />
        ) : (
          <MastodonPost post={post} />
        )}
      </RecommendationTracker>
    );
  }
);
BlueskyPostCard.displayName = "BlueskyPostCard";
