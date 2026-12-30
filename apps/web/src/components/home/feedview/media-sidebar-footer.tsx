"use client";

import { Button } from "@asm/ui/shadui/button";
import {
  CalendarDays,
  Check,
  Clock3,
  Eye,
  FileText,
  ImageOff,
  Images,
  MessageSquare,
  Music2,
  Play,
} from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { useState } from "react";

import AuraVoteButton from "@/components/posts/actions/aura-vote-button";
import BookmarkButton from "@/components/posts/actions/bookmark-button";
import ExplicitContentGate from "@/components/posts/content/explicit-content-gate";
import { usePostViewCount } from "@/components/posts/effects/view-counter";
import {
  ExternalBookmarkButton,
  ExternalShareButton,
  ExternalVoteButton,
} from "@/components/protocols/external-post-controls";
import { calendarLabel } from "@/lib/calendar-label";
import { isBookmarkedByUser } from "@/lib/posts/post-normalize";
import { getPostMediaPath, getPostPath } from "@/lib/posts/post-url";
import type { PresentedPost } from "@/lib/posts/presentation";
import type { Media } from "@/lib/types";
import { cn, formatNumber } from "@/lib/utils";
import { getMediaImageUrl, getMediaProxyUrl } from "@/lib/utils/image-url";

import ShareButton from "./share-button";

function Thumbnail({ item }: { item: Media }) {
  const [failed, setFailed] = useState(false);
  if (item.type === "AUDIO") {
    return <Music2 aria-hidden />;
  }
  if (item.type === "DOCUMENT") {
    return <FileText aria-hidden />;
  }
  if (failed) {
    return <ImageOff aria-hidden />;
  }
  const video = item.type === "VIDEO";
  return (
    <>
      <Image
        alt=""
        fill
        unoptimized
        sizes="180px"
        className="object-cover motion-safe:transition-transform motion-safe:duration-200 motion-safe:group-hover:scale-105"
        src={
          video
            ? getMediaProxyUrl(item)
            : getMediaImageUrl(item, "thumb-webp.webp")
        }
        onError={() => setFailed(true)}
      />
      <span
        aria-hidden
        className="absolute inset-0 rounded-[inherit] inset-ring inset-ring-white/25"
      />
      {video ? (
        <span className="relative grid size-7 place-items-center rounded-full bg-black/55 text-white ring-1 ring-white/30">
          <Play className="ml-0.5 size-3.5! fill-current" />
        </span>
      ) : null}
    </>
  );
}

interface GalleryProps {
  media: Media[];
  currentIndex: number;
  onSelect: (index: number) => void;
}

function MediaStrip({ media, currentIndex, onSelect }: GalleryProps) {
  return (
    <fieldset
      aria-label="Post attachments"
      className={cn(
        "well-3d grid gap-2.5 rounded-2xl! p-2",
        media.length === 2 && "grid-cols-2",
        media.length === 3 && "grid-cols-3",
        media.length >= 4 && "grid-cols-4"
      )}
    >
      {media.map((item, index) => {
        const selected = currentIndex === index;
        return (
          <Button
            key={item.id}
            type="button"
            aria-current={selected}
            aria-label={`Select media ${index + 1} of ${media.length}`}
            aria-description={item.altText || undefined}
            title={item.altText || undefined}
            variant={selected ? "premium" : "surface"}
            className={cn(
              "group relative h-auto min-w-0 rounded-xl! p-[3px] focus-visible:outline-offset-2",
              media.length === 2 ? "aspect-[3/2]" : "aspect-square"
            )}
            onClick={() => onSelect(index)}
          >
            <span className="bg-muted text-muted-foreground relative grid size-full place-items-center overflow-hidden rounded-[9px]">
              <Thumbnail item={item} />
            </span>
            {selected ? (
              <span
                aria-hidden
                className="orange-3d-surface absolute top-2 right-2 grid size-5 place-items-center rounded-full bg-linear-to-b from-[#ff9500] to-[#e65500] text-white"
              >
                <Check className="size-3.5!" strokeWidth={3} />
              </span>
            ) : null}
          </Button>
        );
      })}
    </fieldset>
  );
}

const actionClass =
  "btn-3d-surface size-9! shrink-0 focus-visible:ring-ring focus-visible:ring-2";
export function MediaSidebarFooter({
  post,
  media,
  currentIndex,
  onSelect,
  viewerId,
  shareThumbnail,
}: GalleryProps & {
  post: PresentedPost;
  viewerId?: string;
  shareThumbnail?: string;
}) {
  const date = new Date(post.createdAt);
  const views = usePostViewCount(
    post.external ? null : post.id,
    post.viewCount ?? 0
  );
  const strip =
    media.length > 1 && !post.moderated ? (
      <MediaStrip
        media={media}
        currentIndex={currentIndex}
        onSelect={onSelect}
      />
    ) : null;
  return (
    <div className="mt-3.5 space-y-3">
      {strip && post.explicitContent ? (
        <ExplicitContentGate
          revealKey={post.id}
          className="w-full"
          compact
          label="Explicit"
        >
          {strip}
        </ExplicitContentGate>
      ) : (
        strip
      )}
      <div className="text-muted-foreground flex min-h-6 flex-wrap items-center gap-x-3 gap-y-1.5 text-xs font-medium tabular-nums">
        <time dateTime={date.toISOString()} className="flex items-center gap-3">
          <span className="inline-flex items-center gap-1.5">
            <CalendarDays aria-hidden className="size-3.5" />
            <span suppressHydrationWarning>
              {calendarLabel(date, "d MMM yyyy")}
            </span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Clock3 aria-hidden className="size-3.5" />
            <span suppressHydrationWarning>
              {calendarLabel(date, "h:mm a")}
            </span>
          </span>
        </time>
        <div className="ml-auto flex items-center gap-2">
          {post.external ? null : (
            <span className="inline-flex items-center gap-1" title="Views">
              <Eye className="size-3.5" />
              {formatNumber(views)}
            </span>
          )}
          {strip ? (
            <span
              className="chip-3d inline-flex items-center gap-1.5 rounded-full! px-2.5 py-1"
              aria-live="polite"
            >
              <Images aria-hidden className="size-3.5" />
              {currentIndex + 1} / {media.length}
            </span>
          ) : null}
        </div>
      </div>
      <div className="border-border/70 flex flex-wrap items-center gap-2.5 border-t pt-3.5 pb-0.5">
        <Button
          asChild
          variant="surface"
          className="h-9 gap-1.5 px-3 text-[13px] font-semibold tabular-nums"
        >
          <Link aria-label="View eddies" href={getPostPath(post)}>
            <MessageSquare
              className={cn(
                "size-4.5!",
                post._count.comments > 0 && "fill-current"
              )}
            />
            {formatNumber(post._count.comments)}
          </Link>
        </Button>
        {post.external ? (
          <ExternalVoteButton post={post.external} layout="media" />
        ) : (
          <AuraVoteButton
            layout="media"
            authorName={post.user?.displayName || post.user?.username}
            initialState={{
              aura: post.aura ?? 0,
              userVote: post.vote?.[0]?.value ?? 0,
            }}
            postId={post.id}
          />
        )}
        <div className="ml-auto flex items-center gap-2.5">
          {post.external ? (
            <ExternalShareButton post={post.external} className={actionClass} />
          ) : (
            <ShareButton
              className={actionClass}
              description={post.content}
              dialogDescription="Share this media with your network"
              dialogTitle="Share Media"
              postId={post.id}
              shareUrl={`${typeof window === "undefined" ? "" : window.location.origin}${getPostMediaPath(post, currentIndex)}`}
              thumbnail={shareThumbnail}
              title={`${post.user?.displayName || post.user?.username || "Post"} (@${post.user?.username || "unknown"}) on asocialmedia`}
            />
          )}
          {post.external ? (
            <ExternalBookmarkButton
              post={post.external}
              className={actionClass}
            />
          ) : (
            <BookmarkButton
              className={actionClass}
              initialState={{
                isBookmarkedByUser: isBookmarkedByUser(post, viewerId),
              }}
              postId={post.id}
            />
          )}
        </div>
      </div>
    </div>
  );
}
