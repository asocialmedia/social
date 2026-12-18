import {
  isFeedPromotion,
  postHasExplicitMedia,
} from "@asm/protocols/discovery";

import type { FeedPost, PostsPage } from "@/features/feed/lib/feed-types";

export interface RelatedPages {
  communityPages: number;
  cursor: string | null;
  done: boolean;
  seenCursors: string[];
  posts: FeedPost[];
}

export function initialRelatedPages(community: boolean): RelatedPages {
  return {
    communityPages: community ? 2 : 0,
    cursor: null,
    done: false,
    seenCursors: [],
    posts: [],
  };
}

export function appendRelatedPage(
  current: RelatedPages,
  page: PostsPage,
  exclude: string,
  showExplicit = false
): RelatedPages {
  const ids = new Set([exclude, ...current.posts.map((post) => post.id)]);
  const incoming = page.posts.filter((post) => {
    if (
      (!showExplicit &&
        (postHasExplicitMedia(post) ||
          (post.parentPost && postHasExplicitMedia(post.parentPost)))) ||
      isFeedPromotion(post) ||
      post.isGust ||
      ids.has(post.id)
    ) {
      return false;
    }
    ids.add(post.id);
    return true;
  });
  const cursor =
    page.nextCursor && !current.seenCursors.includes(page.nextCursor)
      ? page.nextCursor
      : null;
  const communityPages = cursor ? Math.max(0, current.communityPages - 1) : 0;
  const transition = current.communityPages > 0 && !communityPages;
  return {
    communityPages,
    cursor: transition ? null : cursor,
    seenCursors: transition || !cursor ? [] : [...current.seenCursors, cursor],
    done: !transition && !cursor,
    posts: [...current.posts, ...incoming],
  };
}
