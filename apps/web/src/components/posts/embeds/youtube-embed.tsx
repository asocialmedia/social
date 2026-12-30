"use client";

import { ArrowUpRight, Play } from "lucide-react";
import { useState } from "react";

import type { LinkEmbed } from "@/lib/link-embeds/shared";

import {
  embedImageProxyUrl,
  useEmbedImageError,
  youtubeEmbedThumbnail,
} from "./embed-utils";
import { YouTubeIcon } from "./link-badge";

// YouTube preview: a click-to-play facade (thumbnail + play button) that
// swaps to the youtube-nocookie player on demand. Nothing from Google loads
// until the viewer opts in, and the video id is validated server-side
// against the strict 11-char base64url alphabet, so the iframe src is
// always exactly /embed/<id>.

export function YouTubeEmbed({
  embed,
  compact = false,
}: {
  embed: LinkEmbed;
  compact?: boolean;
}) {
  const [playing, setPlaying] = useState(false);
  const videoId = embed.videoId ?? "";
  const thumbnail = youtubeEmbedThumbnail(videoId);
  const image = useEmbedImageError(thumbnail);

  if (!thumbnail) {
    return null;
  }

  return (
    <div
      className={`embed-panel-3d overflow-hidden ${compact ? "flex h-50 flex-col" : ""}`}
    >
      <a
        aria-label={`Open on YouTube: ${embed.title}`}
        className="flex shrink-0 items-center gap-1.5 p-3 pb-2"
        href={embed.url}
        onClick={(event) => event.stopPropagation()}
        rel="nofollow ugc noopener noreferrer"
        target="_blank"
      >
        <YouTubeIcon className="size-[22px] shrink-0" />
        <span className="text-muted-foreground flex-1 truncate text-xs">
          {embed.videoAuthor ?? embed.siteName ?? "YouTube"}
        </span>
        <ArrowUpRight
          aria-hidden="true"
          className="text-muted-foreground size-3.5 shrink-0"
        />
      </a>
      <div
        className={`relative w-full bg-black ${compact ? "min-h-0 flex-1" : "aspect-video"}`}
      >
        {playing ? (
          // oxlint-disable-next-line react/iframe-missing-sandbox -- the YouTube player requires scripts; the embed is same-scheme youtube-nocookie with a server-validated 11-char id
          <iframe
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
            allowFullScreen
            className="absolute inset-0 size-full"
            loading="lazy"
            referrerPolicy="strict-origin-when-cross-origin"
            src={`https://www.youtube-nocookie.com/embed/${videoId}?autoplay=1&playsinline=1&controls=1&rel=0`}
            title={embed.title}
          />
        ) : (
          <button
            aria-label={`Play video: ${embed.title}`}
            className="group/play absolute inset-0 size-full cursor-pointer focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-white"
            onClick={(event) => {
              event.stopPropagation();
              setPlaying(true);
            }}
            type="button"
          >
            {thumbnail && !image.failed ? (
              // eslint-disable-next-line @next/next/no-img-element -- proxy/CDN origin, optimizer rejects these paths
              <img
                alt=""
                className="size-full object-cover"
                loading="lazy"
                onError={image.handleError}
                referrerPolicy="no-referrer"
                src={embedImageProxyUrl(thumbnail)}
              />
            ) : null}
            <span className="absolute inset-0 flex items-center justify-center bg-black/25 transition-colors duration-150 group-hover/play:bg-black/15">
              <span
                className={`btn-3d flex items-center justify-center motion-safe:group-hover/play:scale-105 motion-safe:group-active/play:scale-95 ${compact ? "size-8" : "size-13"}`}
              >
                <Play
                  aria-hidden="true"
                  className={`ml-0.5 fill-current ${compact ? "size-3.5" : "size-[22px]"}`}
                />
              </span>
            </span>
          </button>
        )}
      </div>
      <p className="text-foreground h-14 shrink-0 px-3 py-2 text-sm font-medium">
        <span className="line-clamp-2">{embed.title}</span>
      </p>
    </div>
  );
}
