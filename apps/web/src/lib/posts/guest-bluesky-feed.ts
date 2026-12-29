import "server-only";
import { filterExternalMediaSafety } from "@asm/db";
import type { ExternalPost } from "@asm/protocols/contracts";
import {
  abortable,
  blueskyMediaIsExplicit,
  hasRestrictedDiscoveryLabels,
  hasEstablishedEngagement,
  isFreshDiscoveryTimestamp,
  feedHistoryStart,
} from "@asm/protocols/discovery";

import {
  cachedDiscoveryHead,
  discoveryCacheKey,
} from "@/lib/protocols/discovery-cache";

export { guestDiscoveryLocale } from "./guest-discovery-locale";

function isPublicPost(post: ExternalPost, now: number) {
  if (
    !isFreshDiscoveryTimestamp(
      post.createdAt,
      now,
      feedHistoryStart("latest", now)
    ) ||
    !hasEstablishedEngagement(post) ||
    blueskyMediaIsExplicit(post)
  ) {
    return false;
  }
  let current: ExternalPost | undefined = post;
  while (current) {
    if (hasRestrictedDiscoveryLabels(current)) {
      return false;
    }
    current = current.quote;
  }
  return true;
}

function publicSnapshot(post: ExternalPost): ExternalPost {
  return {
    ...post,
    asm: undefined,
    discoveryContext: undefined,
    networkRecommendationToken: undefined,
    quote: post.quote ? publicSnapshot(post.quote) : undefined,
    recommendationSources: undefined,
  };
}

export async function getGuestBlueskyFeed(
  locale: string
): Promise<ExternalPost[]> {
  const signal = AbortSignal.timeout(250);
  try {
    const cached = await abortable(
      cachedDiscoveryHead(discoveryCacheKey("latest", locale, [])),
      signal
    );
    if (!cached) {
      return [];
    }
    const now = Date.now();
    const posts = await abortable(
      filterExternalMediaSafety(
        cached.page.items.filter((post) => isPublicPost(post, now)),
        { feed: true }
      ),
      signal
    );
    return posts.map(publicSnapshot);
  } catch {
    // A cold or unavailable network must not hold the native public feed behind it.
    return [];
  }
}
