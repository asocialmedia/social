import { postHasExplicitMedia } from "@asm/protocols/discovery";

import type { FeedPost } from "./feed-types";

// Persistent snapshots can outlive a session or a change in eligibility.
export function cacheablePost(post: FeedPost) {
  return (
    !post.moderated &&
    !postHasExplicitMedia(post) &&
    !(
      post.parentPost &&
      (post.parentPost.moderated || postHasExplicitMedia(post.parentPost))
    )
  );
}
