import { getCommunityFeedPage, promotionPolicy } from "@asm/db";
import type { PostsPage } from "@asm/db";
import type { CommunityFeedSelection } from "@asm/db/communities";
import { isFeedPromotion } from "@asm/protocols/discovery";

import { explicitContentEnabled } from "@/lib/posts/explicit-content-enabled";
import { postsForReader } from "@/lib/posts/reader-content-policy";
import { hydrateViewerPosts } from "@/lib/posts/thread-reply-restrictions";

export async function readCommunityPostsPage(
  communityId: string,
  userId: string,
  selection: CommunityFeedSelection,
  cursor?: string
): Promise<PostsPage> {
  const { sort, ...filters } = selection;
  const page = await getCommunityFeedPage({
    communityId,
    cursor,
    filters,
    loggedInUserId: userId,
    sort,
  });

  const policy = await promotionPolicy(page.posts, userId);
  return {
    nextCursor: page.nextCursor,
    posts: await hydrateViewerPosts(
      postsForReader(page.posts, await explicitContentEnabled(userId)).filter(
        (post) => !policy.suppressed.has(post.id) && !isFeedPromotion(post)
      ),
      userId
    ),
  };
}
