import { worldImageUrl } from "@asm/ui/lib/world-stories";

import { feedAvatar } from "./feed-avatar";
import type { FeedPost } from "./feed-types";
import { embedImageUrl } from "./link-embeds";
import {
  isAudioMedia,
  isVideoMedia,
  mediaGridImageUrl,
  feedPreviewImageUrl,
  mediaPosterUrl,
} from "./media-url";

export type FeedPrefetchItem = FeedPost | { worldKey: string };

// Match the rendered image URLs, deduplicate shared avatars, and key work by
// media identity so view-count updates do not restart the same prefetch batch.
export function feedPrefetchUrls(
  posts: FeedPrefetchItem[],
  apiBase: string,
  pixelWidth?: number
): string[] {
  const urls = new Set<string>();
  for (const post of posts.slice(0, 20)) {
    if (urls.size >= 16) {
      break;
    }
    if ("worldKey" in post) {
      urls.add(embedImageUrl(apiBase, worldImageUrl(post.worldKey)));
      continue;
    }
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
            ? feedPreviewImageUrl(apiBase, media, pixelWidth)
            : mediaGridImageUrl(apiBase, media)
        );
      }
      if (urls.size >= 16) {
        return [...urls].slice(0, 16);
      }
    }
  }
  return [...urls].slice(0, 16);
}

// Visible cards have already requested their assets. Start at the next row
// so heavy grids behind the reader cannot exhaust the whole window.
export function feedPrefetchStart(lastVisible: number): number {
  return Math.max(0, lastVisible + 1);
}

// Keep just the last window. A failed image can be retried after it leaves view.
export function newPrefetchUrls(
  previous: readonly string[],
  next: readonly string[]
) {
  const known = new Set(previous);
  return next.filter((url) => !known.has(url));
}

// Expo cannot cancel a running prefetch. Replace pending work on a fling and
// limit outstanding calls across windows. One bad thumbnail only fails itself.
export function createFeedPrefetchQueue(
  load: (url: string) => Promise<boolean>
) {
  const active = new Set<string>();
  const ready = new Set<string>();
  let pending: string[] = [];
  let windowUrls = new Set<string>();

  async function start(url: string) {
    active.add(url);
    try {
      if ((await load(url)) && windowUrls.has(url)) {
        ready.add(url);
      }
    } catch {
      // The visible image can retry a failed speculative load.
    } finally {
      active.delete(url);
      pump();
    }
  }

  function pump() {
    while (active.size < 4 && pending.length) {
      const url = pending.shift();
      if (url) {
        void start(url);
      }
    }
  }

  return (urls: readonly string[]) => {
    windowUrls = new Set(urls);
    for (const url of ready) {
      if (!windowUrls.has(url)) {
        ready.delete(url);
      }
    }
    pending = newPrefetchUrls([...ready, ...active], [...windowUrls]);
    pump();
  };
}
