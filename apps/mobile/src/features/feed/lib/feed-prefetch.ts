import { feedAvatar } from "./feed-avatar";
import type { FeedPost } from "./feed-types";
import { embedImageUrl } from "./link-embeds";
import {
  isAudioMedia,
  isVideoMedia,
  mediaGridImageUrl,
  mediaImageUrl,
  mediaPosterUrl,
} from "./media-url";

// Match the rendered image URLs, deduplicate shared avatars, and key work by
// media identity so view-count updates do not restart the same prefetch batch.
export function feedPrefetchUrls(
  posts: FeedPost[],
  apiBase: string,
  pixelWidth?: number
): string[] {
  const urls = new Set<string>();
  for (const post of posts.slice(0, 20)) {
    // Expo prefetch always populates a cache. Mastodon assets require live authorization.
    if (post.external?.source === "mastodon") {
      continue;
    }
    const avatar = post.user?.avatarUrl;
    if (avatar) {
      urls.add(feedAvatar(post.user, apiBase).thumbnail);
    }
    if (post.explicitContent || post.moderated) {
      continue;
    }
    const preview = post.external?.externalLink?.thumbnailUrl;
    if (preview) {
      urls.add(embedImageUrl(apiBase, preview));
    }
    const attachments = post.attachments ?? [];
    for (const media of attachments) {
      if (!media?.id || isAudioMedia(media)) {
        continue;
      }
      if (isVideoMedia(media)) {
        if (!media.id.startsWith("https://") || media.thumbnailKey) {
          urls.add(mediaPosterUrl(apiBase, media.id, media.thumbnailKey));
        }
      } else {
        urls.add(
          attachments.length === 1
            ? mediaImageUrl(apiBase, media, pixelWidth)
            : mediaGridImageUrl(apiBase, media)
        );
      }
      if (urls.size >= 16) {
        return [...urls].slice(0, 16);
      }
    }
    if (urls.size >= 16) {
      break;
    }
  }
  return [...urls].slice(0, 16);
}

// Advance in blocks so a one-row scroll does not start a new request batch.
export function feedPrefetchStart(lastVisible: number): number {
  return Math.max(0, Math.floor(lastVisible / 6) * 6);
}

// Keep just the last window. A failed image can be retried after it leaves view.
export function newPrefetchUrls(
  previous: readonly string[],
  next: readonly string[]
) {
  const known = new Set(previous);
  return next.filter((url) => !known.has(url));
}
