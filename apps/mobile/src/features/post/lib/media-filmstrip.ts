import type { FeedMedia } from "@/features/feed/lib/feed-types";
import {
  isAudioMedia,
  isVideoMedia,
  mediaGridImageUrl,
  mediaPosterUrl,
} from "@/features/feed/lib/media-url";

export const THUMBNAIL_STEP = 48;

export function filmstripOffset(page: number) {
  "worklet";
  return -(page + 0.5) * THUMBNAIL_STEP;
}

export function scrubPage(origin: number, translation: number, count: number) {
  "worklet";
  return Math.max(
    0,
    Math.min(count - 1, origin - translation / THUMBNAIL_STEP)
  );
}

export function thumbnailUrl(apiBase: string, media: FeedMedia) {
  if (isAudioMedia(media)) {
    return null;
  }
  if (isVideoMedia(media)) {
    if (media.id.startsWith("https://") && !media.thumbnailKey) {
      return null;
    }
    return mediaPosterUrl(apiBase, media.id, media.thumbnailKey);
  }
  return mediaGridImageUrl(apiBase, media, 144);
}
