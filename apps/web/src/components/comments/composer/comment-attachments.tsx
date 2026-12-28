"use client";

import { getEddiePreview, isEddieProcessing } from "@asm/ui/lib/eddie-outbox";
import noMediaImage from "@assets/general/nomedia.png";
import Image from "next/image";
import { useCallback, useState } from "react";

import type { Media } from "@/lib/types";
import { cn, isGifUrl, supportsTransparency } from "@/lib/utils";
import {
  getDefaultAvatar,
  getMediaImageSrcSet,
  getMediaProxyUrl,
  getMediaVideoUrl,
} from "@/lib/utils/image-url";

interface CommentMediaProps {
  media: Media & { status?: string };
  viewerId?: string;
}

// A single attachment inside an eddie. Images and videos render inline; any
// failure to load falls back to the nomedia placeholder with a short error
// message so a broken attachment never leaves an empty hole in the thread.
export function CommentMedia({ media, viewerId }: CommentMediaProps) {
  const [failed, setFailed] = useState(false);
  const [isLoading, setIsLoading] = useState(true);

  const handleError = useCallback(() => {
    setFailed(true);
    setIsLoading(false);
  }, []);

  const handleLoad = useCallback(() => {
    setIsLoading(false);
  }, []);

  if (isEddieProcessing(media.status)) {
    const preview = getEddiePreview(viewerId, media.id);
    return (
      <div className="space-y-1">
        {preview ? (
          <Image
            src={preview}
            alt={media.altText || "Eddie attachment"}
            unoptimized
            loading="eager"
            width={384}
            height={288}
            className="max-h-72 w-auto rounded-lg object-contain"
          />
        ) : null}
        <output className="text-muted-foreground text-xs">
          Processing attachment…
        </output>
      </div>
    );
  }
  if (failed) {
    return (
      <div className="border-border/60 bg-muted/30 text-muted-foreground flex items-center gap-2 rounded-lg border border-dashed px-3 py-2 text-sm">
        <Image
          alt=""
          className="h-6 w-6 rounded object-contain opacity-70"
          height={24}
          src={noMediaImage}
          width={24}
        />
        <span>This attachment couldn't load.</span>
      </div>
    );
  }

  if (media.type === "VIDEO" || media.mimeType?.startsWith("video/")) {
    // Legacy videos attached before the images-only rule still render inline.
    return (
      <div className="mt-2 max-w-sm">
        {/* oxlint-disable-next-line jsx-a11y/media-has-caption -- user-uploaded videos may not carry captions */}
        <video
          className="max-h-72 w-full rounded-lg object-contain"
          controls
          onError={handleError}
          playsInline
          poster={getMediaProxyUrl(media)}
          preload="metadata"
          src={getMediaVideoUrl(media.id)}
        />
      </div>
    );
  }

  return (
    <div className="relative mt-2 max-w-sm">
      {isLoading ? (
        <div className="animate-shimmer from-muted/50 via-muted to-muted/50 h-72 w-full rounded-lg bg-gradient-to-r bg-[length:200%_100%]" />
      ) : null}
      <div className="relative overflow-hidden rounded-lg">
        {/* eslint-disable-next-line @next/next/no-img-element -- srcSet responsive image; Next Image does not expose it with unoptimized proxy URLs */}
        <img
          alt={media.altText || "Attachment"}
          className={cn(
            "max-h-72 w-auto rounded-lg object-contain",
            isLoading && "invisible"
          )}
          decoding="async"
          height={media.height ?? 480}
          loading="lazy"
          onError={handleError}
          onLoad={handleLoad}
          sizes="(max-width: 640px) 100vw, 384px"
          src={getMediaProxyUrl(media)}
          srcSet={getMediaImageSrcSet(media)}
          width={media.width ?? 640}
        />
      </div>
    </div>
  );
}

interface CommentAttachmentsProps {
  attachments?: Media[] | null;
  viewerId?: string;
  className?: string;
}

export function CommentAttachments({
  attachments,
  viewerId,
  className,
}: CommentAttachmentsProps) {
  if (!attachments || !Array.isArray(attachments) || attachments.length === 0) {
    return null;
  }

  return (
    <div
      className={cn(
        "mt-1.5 flex flex-wrap gap-2",
        attachments.length > 1 && "max-w-md",
        className
      )}
    >
      {attachments.map((media) => (
        <CommentMedia key={media.id} media={media} viewerId={viewerId} />
      ))}
    </div>
  );
}

// Avatar with an error fallback to the default person avatar. Used when an
// eddie's author image fails to load (or was never set) so the thread never
// shows a broken image tile or the broken-media icon in place of a face.
export function CommentAvatarFallback({
  className,
  src,
}: {
  className?: string;
  src?: string | null;
}) {
  const [failed, setFailed] = useState(false);
  const resolved = !src || failed ? getDefaultAvatar() : src;
  // Storage avatars are served through our /api/users/avatar/{id}/image proxy;
  // the image optimizer rejects same-origin /api/ URLs, so proxy and GIF
  // sources must bypass optimization (the proxy already serves sized bytes).
  const isProxySrc = resolved.startsWith("/api/");
  const transparent = supportsTransparency(resolved);

  return (
    <Image
      alt=""
      className={cn(
        "avatar-ring aspect-square flex-none rounded-xl bg-gradient-to-b from-[hsl(var(--muted))] to-[hsl(var(--background-alt))]",
        transparent ? "object-contain" : "object-cover",
        className
      )}
      height={40}
      onError={() => setFailed(true)}
      src={resolved}
      unoptimized={isProxySrc || isGifUrl(src)}
      width={40}
    />
  );
}
