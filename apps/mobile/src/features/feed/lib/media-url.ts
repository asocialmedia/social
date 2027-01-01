// Media + view helpers for post cards, ported from web
// (lib/utils/image-url.ts media fns). Single-image-per-tile selection (no
// srcset on native): feed singles use the lg rung, grids the md rung, GIFs
// bypass variants to preserve animation, videos use poster + progressive MP4.

import { imageVariantForWidth } from "@asm/media";

import type { FeedMedia } from "./feed-types";

export function mediaVariantUrl(
  apiBase: string,
  mediaId: string,
  variant: string
): string {
  if (mediaId.startsWith("/api/protocols/mastodon/attachment?")) {
    return new URL(mediaId, apiBase).href;
  }
  if (mediaId.startsWith("https://")) {
    return mediaId;
  }
  return `${apiBase.replace(/\/+$/, "")}/api/media/${mediaId}/v/${variant}?d=4`;
}

export function feedImagePixelWidth({
  width,
  scale,
}: {
  width: number;
  scale: number;
}) {
  return Math.min(width - 32, 640) * scale;
}

export function mediaImageUrl(
  apiBase: string,
  media: FeedMedia,
  pixelWidth = 1200
): string {
  if (media.id.startsWith("/api/protocols/mastodon/attachment?")) {
    return new URL(
      media.type === "VIDEO" ? `${media.id}&poster=1` : media.id,
      apiBase
    ).href;
  }
  if (media.id.startsWith("https://")) {
    return media.id;
  }
  if (media.mimeType === "image/gif") {
    return `${apiBase.replace(/\/+$/, "")}/api/media/${media.id}`;
  }
  return `${mediaVariantUrl(
    apiBase,
    media.id,
    imageVariantForWidth(pixelWidth, media.width)
  )}&format=avif`;
}

// A Bluesky card can use the feed rendition. The viewer still opens the original.
export function feedPreviewImageUrl(
  apiBase: string,
  media: FeedMedia,
  pixelWidth?: number
): string {
  if (
    media.id.startsWith("https://cdn.bsky.app/") &&
    media.thumbnailKey?.startsWith(
      "https://cdn.bsky.app/img/feed_thumbnail/"
    ) &&
    !isGifMedia(media)
  ) {
    return media.thumbnailKey;
  }
  return mediaImageUrl(apiBase, media, pixelWidth);
}

export function mediaGridImageUrl(
  apiBase: string,
  media: FeedMedia,
  pixelWidth = 800
): string {
  if (media.id.startsWith("/api/protocols/mastodon/attachment?")) {
    return new URL(
      media.type === "VIDEO" ? `${media.id}&poster=1` : media.id,
      apiBase
    ).href;
  }
  if (media.id.startsWith("https://")) {
    return media.thumbnailKey ?? media.id;
  }
  if (media.mimeType === "image/gif") {
    return `${apiBase.replace(/\/+$/, "")}/api/media/${media.id}`;
  }
  return `${mediaVariantUrl(
    apiBase,
    media.id,
    imageVariantForWidth(pixelWidth, media.width)
  )}&format=avif`;
}

export function mediaPosterUrl(
  apiBase: string,
  mediaId: string,
  thumbnail?: string | null
): string {
  if (mediaId.startsWith("/api/protocols/mastodon/attachment?")) {
    return new URL(`${mediaId}&poster=1`, apiBase).href;
  }
  if (mediaId.startsWith("https://")) {
    return thumbnail ?? mediaId;
  }
  return `${apiBase.replace(/\/+$/, "")}/api/media/${mediaId}?thumb=1`;
}

// Remote videos carry their stream URL in `id`; only hand a real poster image
// to expo-image so thumbnails never fail trying to decode .m3u8/.mp4 streams.
export function videoPosterUrl(
  apiBase: string,
  media: Pick<FeedMedia, "id" | "thumbnailKey">
): string | null {
  if (media.id.startsWith("https://") && !media.thumbnailKey) {
    return null;
  }
  return mediaPosterUrl(apiBase, media.id, media.thumbnailKey);
}

export function mediaVideoUrl(
  apiBase: string,
  mediaId: string,
  hasHls = false
): string {
  return mediaVariantUrl(
    apiBase,
    mediaId,
    hasHls ? "hls/master.m3u8" : "mp4-h264"
  );
}

export type VideoSourceStep = "primary" | "compatible" | "original";

export function nextVideoSource(
  media: Pick<FeedMedia, "id" | "hasHls" | "mimeType">,
  current: VideoSourceStep
): VideoSourceStep | null {
  if (!/^[A-Za-z0-9_-]+$/.test(media.id) || current === "original") {
    return null;
  }
  if (current === "primary" && media.hasHls) {
    return "compatible";
  }
  return media.mimeType === "video/mp4" ? "original" : null;
}

export function mediaVideoSource(
  apiBase: string,
  media: Pick<FeedMedia, "id" | "hasHls">,
  step: VideoSourceStep = "primary"
) {
  if (step === "original" && /^[A-Za-z0-9_-]+$/.test(media.id)) {
    return `${apiBase.replace(/\/+$/, "")}/api/media/${media.id}`;
  }
  const hls = media.hasHls && step === "primary";
  const uri = mediaVideoUrl(apiBase, media.id, hls);
  // HLS URLs can be extensionless or signed. Let the native player select the HLS decoder explicitly.
  return hls ? { contentType: "hls" as const, uri } : uri;
}

// Audio streams the published original like web's AudioPreview (no
// derivative ladder for audio).
export function mediaAudioUrl(apiBase: string, mediaId: string): string {
  return `${apiBase.replace(/\/+$/, "")}/api/media/${mediaId}`;
}

// Pipeline waveform (200 peaks + durationMs) for the audio row's bars.
export function mediaWavePeaksPath(mediaId: string): string {
  return `/api/media/${mediaId}/v/wave-peaks.json`;
}

// WebVTT captions (stored track, or cues generated from the transcript).
export function mediaCaptionsPath(mediaId: string): string {
  return `/api/media/${mediaId}?captions=1`;
}

const CLEAN_NAME_PATTERN = /^(?<prefix>\d+[-_])?[a-f0-9-]+[-_]?/;

// Display filename for the audio row, mirroring web formatFileName. The
// parameter is optional (unlike web's required one): the repo's auto-fixer
// strips explicit `undefined` arguments, so a zero-arg call is the only
// spelling that survives `bun run check`.
export function formatFileName(
  key?: string | null,
  fallback = "Unknown file"
): string {
  if (!key) {
    return fallback;
  }
  const fileName = key.split("/").pop() || fallback;
  const cleanName = fileName.replace(CLEAN_NAME_PATTERN, "");
  try {
    return decodeURIComponent(cleanName);
  } catch {
    return cleanName;
  }
}

export function isVideoMedia(media: FeedMedia): boolean {
  return media.type === "VIDEO";
}

export function isAudioMedia(media: FeedMedia): boolean {
  return media.type === "AUDIO";
}

export function isGifMedia(media: FeedMedia): boolean {
  return media.mimeType === "image/gif";
}
