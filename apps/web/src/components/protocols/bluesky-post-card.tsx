"use client";

import type { ExternalPost } from "@asm/protocols/contracts";
import { memo, useMemo } from "react";

import PostCard from "@/components/home/feedview/post-card";
import { RecommendationTracker } from "@/components/recommendations/recommendation-tracker";
import { externalPostView } from "@/lib/posts/presentation";

import { BlueskyWarning } from "./bluesky-warning";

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
    const presentation = useMemo(() => externalPostView(post), [post]);
    return (
      <BlueskyWarning key={post.id} item={post}>
        <RecommendationTracker
          exposureFeed={exposureFeed}
          networkSource={post.source}
          networkToken={post.networkRecommendationToken}
          postId={post.id}
        >
          <PostCard detail={detail} isJoined={isJoined} post={presentation} />
        </RecommendationTracker>
      </BlueskyWarning>
    );
  }
);
BlueskyPostCard.displayName = "BlueskyPostCard";
