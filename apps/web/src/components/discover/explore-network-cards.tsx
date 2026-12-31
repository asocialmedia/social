"use client";

import type { ExternalPost } from "@asm/protocols/contracts";
import {
  externalDetailPath,
  externalProfilePath,
} from "@asm/protocols/discovery";
import { Skeleton } from "@asm/ui/shadui/skeleton";
import noMediaImage from "@assets/general/nomedia.png";
import { Play } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { useState } from "react";

import UserAvatar from "@/components/layouts/user/user-avatar";
import { ExternalAiBadge } from "@/components/media/ai-generated-badge";
import { BlueskyIcon } from "@/components/protocols/bluesky-icon";
import { ExternalLikeButton } from "@/components/protocols/external-like-button";
import {
  ExternalSourceIcon,
  MastodonIcon,
} from "@/components/protocols/mastodon-icon";
import { RecommendationTracker } from "@/components/recommendations/recommendation-tracker";
import { SuggestedFollowButton } from "@/components/recommendations/suggested-follow-button";
import { useNetworkSettings } from "@/hooks/feed/use-network-settings";
import { externalNetworkPostAllowed } from "@/lib/posts/network-content-policy";
import { blueskyMediaIsExplicit } from "@/lib/protocols/content-labels";
import type { RecommendedAccount } from "@/lib/recommendations/suggestion-types";
import { cn } from "@/lib/utils";

import { ExploreGustTile } from "./explore-gust-tile";

export function ExploreNetworkAccount({
  account,
}: {
  account: RecommendedAccount;
}) {
  return (
    <article
      className="surface-3d mb-4 break-inside-avoid overflow-hidden rounded-2xl! p-4"
      data-source={account.source}
    >
      <Link
        className="flex min-w-0 flex-col items-center gap-2 text-center"
        href={account.href}
      >
        <UserAvatar
          avatarUrl={account.avatarUrl}
          seed={account.id}
          className="size-16"
          size={64}
        />
        <span className="flex max-w-full items-center gap-1 text-sm font-semibold">
          <span className="truncate">{account.displayName}</span>
          {account.source === "mastodon" ? <MastodonIcon /> : null}
          {account.source === "bluesky" ? (
            <BlueskyIcon className="size-3.5 shrink-0" />
          ) : null}
        </span>
        <span className="text-muted-foreground w-full truncate text-xs">
          @{account.handle}
        </span>
      </Link>
      <p className="text-muted-foreground my-3 line-clamp-2 text-center text-xs">
        {account.reason}
      </p>
      <SuggestedFollowButton account={account} />
    </article>
  );
}

export function ExploreNetworkPost({
  post,
  gust = false,
  exposureFeed,
}: {
  post: ExternalPost;
  gust?: boolean;
  exposureFeed?: string;
}) {
  const network = useNetworkSettings();
  const [imageState, setImageState] = useState<"loading" | "loaded" | "failed">(
    "loading"
  );
  const [media] = post.media;
  const poster =
    media?.type === "video" && post.source === "mastodon"
      ? `${media.url}&poster=1`
      : media?.thumbnailUrl;
  const thumbnail =
    media?.type === "image"
      ? (media.thumbnailUrl ?? media.url)
      : (poster ?? post.externalLink?.thumbnailUrl);
  const explicit = blueskyMediaIsExplicit(post);
  const href = externalDetailPath(post.id);
  let aspectRatio = "4 / 5";
  if (media?.width && media.height) {
    aspectRatio = `${media.width} / ${media.height}`;
  }
  if (
    !externalNetworkPostAllowed(
      post,
      network.settings.preferences,
      network.settings.topicScope
    )
  ) {
    return null;
  }
  if (gust) {
    return (
      <RecommendationTracker
        exposureFeed={exposureFeed}
        networkSource={post.source}
        networkToken={post.networkRecommendationToken}
        postId={post.id}
      >
        <ExploreGustTile
          entry={{ source: post.source, post }}
          grid
          likeAction={
            <ExternalLikeButton
              post={post}
              className="pointer-events-auto -mx-1.5 -my-1 text-white/70 aria-pressed:text-rose-400"
              iconClassName="size-3.5 sm:size-3.5"
            />
          }
        />
      </RecommendationTracker>
    );
  }
  const sourceName = post.source === "mastodon" ? "Mastodon" : "Bluesky";
  return (
    <RecommendationTracker
      exposureFeed={exposureFeed}
      networkSource={post.source}
      networkToken={post.networkRecommendationToken}
      postId={post.id}
    >
      <article
        className="surface-3d group mb-4 break-inside-avoid overflow-hidden rounded-2xl!"
        data-source={post.source}
        data-post-id={post.id}
      >
        <Link className="block" href={href}>
          {thumbnail ? (
            <div
              className="bg-muted relative overflow-hidden"
              style={{ aspectRatio }}
            >
              {thumbnail && imageState !== "failed" ? (
                <Image
                  alt={media?.alt || "Post preview"}
                  onLoad={() => setImageState("loaded")}
                  onError={() => setImageState("failed")}
                  className={cn(
                    "absolute inset-0 size-full object-cover transition-transform group-hover:scale-105",
                    explicit && "blur-lg saturate-50"
                  )}
                  src={thumbnail}
                  fill
                  sizes="(max-width: 768px) 50vw, 300px"
                  unoptimized
                  loading="lazy"
                  decoding="async"
                />
              ) : null}
              {thumbnail && imageState === "loading" ? (
                <Skeleton className="absolute inset-0 size-full rounded-none" />
              ) : null}
              {imageState === "failed" ? (
                <Image
                  alt="Preview unavailable"
                  src={noMediaImage}
                  className="object-contain opacity-50"
                  fill
                  sizes="300px"
                />
              ) : null}
              {media?.type === "video" ? (
                <Play
                  aria-label="Video"
                  className="absolute top-1/2 left-1/2 size-10 -translate-1/2 fill-white text-white drop-shadow"
                />
              ) : null}
              <span className="chip-3d absolute top-2 left-2 flex items-center gap-1 rounded-full! px-2 py-1 text-[10px] font-semibold">
                <ExternalSourceIcon source={post.source} tooltip={false} />
                {sourceName}
              </span>
            </div>
          ) : null}
          <div className="space-y-3 p-3">
            <ExternalAiBadge post={post} />
            <p className="line-clamp-4 text-sm leading-snug wrap-anywhere">
              {post.text || post.externalLink?.title || "Media post"}
            </p>
          </div>
        </Link>
        <div className="flex items-center gap-2 px-3 pb-3">
          <Link
            className="flex min-w-0 flex-1 items-center gap-2"
            href={externalProfilePath(post.author.id)}
          >
            <UserAvatar
              avatarUrl={post.author.avatarUrl}
              seed={post.author.id}
              className="size-8"
              size={32}
            />
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-1 text-xs font-medium">
                <span className="truncate">
                  {post.author.displayName || post.author.handle}
                </span>
              </span>
              <span
                className={cn(
                  "text-muted-foreground block text-[11px]",
                  post.source === "mastodon" ? "wrap-anywhere" : "truncate"
                )}
              >
                @{post.author.handle}
              </span>
            </span>
          </Link>
          <ExternalSourceIcon source={post.source} />
        </div>
        <div className="px-3 pb-3">
          <ExternalLikeButton post={post} />
        </div>
      </article>
    </RecommendationTracker>
  );
}
