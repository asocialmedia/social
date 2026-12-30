"use client";

import type { PostData } from "@asm/db";
import type { ExternalPost } from "@asm/protocols/contracts";
import { externalProfilePath } from "@asm/protocols/discovery";
import { Skeleton } from "@asm/ui/shadui/skeleton";
import noMediaImage from "@assets/general/nomedia.png";
import {
  Clapperboard,
  Eye,
  Flame,
  Heart,
  MessageSquare,
  Play,
} from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";

import UserAvatar from "@/components/layouts/user/user-avatar";
import UserBadge from "@/components/layouts/user/user-badge";
import {
  AiGeneratedBadge,
  ExternalAiBadge,
} from "@/components/media/ai-generated-badge";
import { ExternalSourceIcon } from "@/components/protocols/mastodon-icon";
import { getAuraFlameClass } from "@/lib/aura/aura";
import { blueskyMediaIsExplicit } from "@/lib/protocols/content-labels";
import type { ExploreEntry } from "@/lib/recommendations/mix-explore";
import { cn, formatNumber } from "@/lib/utils";
import { getMediaProxyUrl } from "@/lib/utils/image-url";

type Gust = ExploreEntry<PostData, ExternalPost>;

export function ExploreGustTile({
  entry,
  grid = false,
  priority = false,
  likeAction,
}: {
  entry: Gust;
  grid?: boolean;
  priority?: boolean;
  likeAction?: ReactNode;
}) {
  const local = entry.source === "asm" ? entry.post : undefined;
  const remote = entry.source === "asm" ? undefined : entry.post;
  const media = local?.attachments.find((item) => item.type === "VIDEO");
  const video = remote?.media.find((item) => item.type === "video");
  const explicit = remote
    ? blueskyMediaIsExplicit(remote)
    : local?.explicitContent;
  const preview = media && !explicit ? `/api/media/${media.id}` : undefined;
  const [playing, setPlaying] = useState(false);
  const [imageState, setImageState] = useState<"loading" | "loaded" | "failed">(
    "loading"
  );
  const videoRef = useRef<HTMLVideoElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current) {
        clearTimeout(timer.current);
      }
    },
    []
  );

  function startPreview() {
    if (!preview || timer.current) {
      return;
    }
    timer.current = setTimeout(() => {
      timer.current = null;
      const element = videoRef.current;
      if (element) {
        if (!element.src) {
          element.src = preview;
        }
        void element.play().catch(() => setPlaying(false));
      }
    }, 150);
  }

  function stopPreview() {
    if (timer.current) {
      clearTimeout(timer.current);
    }
    timer.current = null;
    setPlaying(false);
    const element = videoRef.current;
    if (element) {
      element.pause();
      if (element.readyState >= 1 && element.duration > 2) {
        element.currentTime = 2;
      }
    }
  }

  if (local?.moderated || (!media && !video)) {
    return null;
  }
  let poster = media ? getMediaProxyUrl(media) : video?.thumbnailUrl;
  if (video && remote?.source === "mastodon") {
    poster = `${video.url}&poster=1`;
  }
  const fallback = !poster || imageState === "failed";
  const name = remote?.author.displayName || local?.user?.displayName;
  const handle = remote?.author.handle || local?.user?.username;
  const content = remote?.text ?? local?.content;
  const provider = remote?.source === "mastodon" ? "Mastodon" : "Bluesky";
  const label = remote ? `${provider} Gust` : "Gust";
  const author = (
    <>
      <UserAvatar
        avatarUrl={remote?.author.avatarUrl ?? local?.user?.avatarUrl}
        seed={remote?.author.id}
        className={cn(
          "shrink-0 rounded-lg border border-white/40",
          grid ? "size-7" : "size-6"
        )}
      />
      <div className="min-w-0 flex-1 leading-tight">
        <div className="flex items-center gap-1">
          <p className="truncate text-xs font-semibold text-white/95">
            {name || handle || "Anonymous"}
          </p>
          {grid && local ? (
            <UserBadge
              badge={local.user?.badge}
              badges={local.user?.badges}
              communityRoles={local.user?.communityMemberships}
            />
          ) : null}
        </div>
        <p
          className={cn(
            "truncate text-white/70",
            grid ? "text-[11px]" : "text-[10px]"
          )}
        >
          @{handle || "unknown"}
        </p>
      </div>
      {!grid && local ? (
        <UserBadge
          badge={local.user?.badge}
          badges={local.user?.badges}
          communityRoles={local.user?.communityMemberships}
          className="hidden shrink-0 sm:inline-flex"
        />
      ) : null}
    </>
  );
  const authorRow = cn("flex min-w-0 items-center", grid ? "gap-2" : "gap-1.5");
  const iconSize = grid ? "size-3.5" : "size-3";
  return (
    <article
      className={cn(
        "group relative block aspect-9/16 w-full break-inside-avoid overflow-hidden rounded-2xl bg-neutral-900",
        grid
          ? "shadow-xs transition-all duration-300 hover:-translate-y-1 hover:shadow-xl"
          : "shadow-sm sm:w-44"
      )}
      data-source={entry.source}
      data-post-id={entry.post.id}
    >
      <Link
        className="absolute inset-0"
        onMouseEnter={startPreview}
        onMouseLeave={stopPreview}
        href={`/gusts?id=${encodeURIComponent(entry.post.id)}`}
        aria-label={`Open ${label} by ${name || handle || "Anonymous"}`}
      >
        {!fallback && imageState === "loading" ? (
          <Skeleton aria-hidden className="bg-muted absolute inset-0" />
        ) : null}
        <Image
          alt={video?.alt || content || "Gust video"}
          className={cn(
            "h-full w-full object-cover transition-opacity duration-300",
            explicit && "opacity-60 blur-lg saturate-50",
            fallback && "object-contain opacity-50",
            playing && "opacity-0"
          )}
          fill
          loading={priority ? "eager" : "lazy"}
          sizes={
            grid
              ? "(max-width: 640px) 50vw, (max-width: 1024px) 33vw, 25vw"
              : "(max-width: 640px) 144px, 176px"
          }
          src={
            imageState === "failed" ? noMediaImage : (poster ?? noMediaImage)
          }
          unoptimized
          onLoad={() => {
            if (!fallback) {
              setImageState("loaded");
            }
          }}
          onError={() => setImageState("failed")}
        />
        {preview ? (
          // oxlint-disable-next-line jsx-a11y/media-has-caption -- muted hover preview
          <video
            className={cn(
              "absolute inset-0 h-full w-full object-cover transition-opacity duration-300",
              playing ? "opacity-100" : "opacity-0"
            )}
            loop
            muted
            playsInline
            preload="none"
            ref={videoRef}
            onPlaying={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
          />
        ) : null}
        <div
          data-gust-source={entry.source}
          className={cn(
            "chip-3d text-foreground absolute z-10 flex items-center gap-1 rounded-full px-2 py-0.5",
            grid ? "top-2.5 left-2.5" : "top-2 left-2"
          )}
        >
          {remote ? (
            <span className="inline-flex shrink-0 [&_svg]:size-3">
              <ExternalSourceIcon source={remote.source} tooltip={false} />
            </span>
          ) : (
            <Clapperboard className="text-primary size-3" />
          )}
          <span className="text-[10px] font-bold">Gust</span>
        </div>
        {grid && !playing ? (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center opacity-0 transition-opacity duration-200 group-hover:opacity-100">
            <div className="flex size-12 items-center justify-center rounded-full bg-black/50 text-white backdrop-blur-md">
              <Play className="ml-0.5 size-6 fill-white text-white" />
            </div>
          </div>
        ) : null}
      </Link>
      <div
        className={cn(
          "pointer-events-none absolute inset-x-0 bottom-0 bg-linear-to-t from-black/90 via-black/40 to-transparent text-white",
          grid ? "p-3 pt-8" : "p-2.5 pt-6"
        )}
      >
        {media ? (
          <AiGeneratedBadge className="mb-2 w-fit" media={media} />
        ) : null}
        {remote ? (
          <ExternalAiBadge className="mb-2 w-fit" post={remote} />
        ) : null}
        {grid && remote ? (
          <Link
            href={externalProfilePath(remote.author.id)}
            className={cn(authorRow, "pointer-events-auto")}
          >
            {author}
          </Link>
        ) : (
          <div className={authorRow}>{author}</div>
        )}
        {!grid && local ? (
          <UserBadge
            badge={local.user?.badge}
            badges={local.user?.badges}
            className="mt-1 shrink-0 sm:hidden"
            communityRoles={local.user?.communityMemberships}
          />
        ) : null}
        {content ? (
          <p
            className={
              grid
                ? "mt-1.5 line-clamp-2 text-xs text-white/85"
                : "mt-1 line-clamp-1 text-[11px] text-white/80"
            }
          >
            {content}
          </p>
        ) : null}
        <div
          className={cn(
            "flex items-center justify-between text-white/70",
            grid ? "mt-2 text-xs font-medium" : "mt-1.5 text-[10px]"
          )}
        >
          {local ? (
            <>
              <span className="flex items-center gap-1">
                <Eye className={iconSize} />
                {formatNumber(local.viewCount)}
              </span>
              <span className="flex items-center gap-1">
                <Flame
                  className={cn(iconSize, getAuraFlameClass(local.aura))}
                />
                {formatNumber(local.aura)}
              </span>
            </>
          ) : null}
          {remote ? (
            <>
              <span className="flex items-center gap-1">
                <MessageSquare className={iconSize} />
                {formatNumber(remote.upstreamCounts.replies ?? 0)}
              </span>
              {likeAction ?? (
                <span className="flex items-center gap-1">
                  <Heart className={iconSize} />
                  {formatNumber(remote.upstreamCounts.likes ?? 0)}
                </span>
              )}
            </>
          ) : null}
        </div>
      </div>
    </article>
  );
}
