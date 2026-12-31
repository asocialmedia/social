import {
  promotionPolicy,
  canViewCommunity,
  getCommunityBySlug,
  getCommunityFeedPage,
} from "@asm/db";
import type { PostsPage } from "@asm/db";
import { readCommunityFeedSelection } from "@asm/db/communities";
import { createLogger } from "@asm/logger";
import { isFeedPromotion } from "@asm/protocols/discovery";

import { readOptionalViewer } from "@/lib/auth/read-viewer";
import { explicitContentEnabled } from "@/lib/posts/explicit-content-enabled";
import { postsForReader } from "@/lib/posts/reader-content-policy";
import { hydrateViewerPosts } from "@/lib/posts/thread-reply-restrictions";

const logger = createLogger({ serviceName: "community-feed-api" });

// The community's own feed. "new" (default) is chronological, "top" ranks by
// post aura. Native posts only; reshares live on the global feed.
export async function GET(
  request: Request,
  context: { params: Promise<{ slug: string }> }
) {
  const { slug } = await context.params;
  const viewer = await readOptionalViewer();
  if (viewer instanceof Response) {
    return viewer;
  }
  const userId = viewer?.id ?? "";
  const url = new URL(request.url);
  const cursor = url.searchParams.get("cursor")?.trim() || undefined;
  const { sort, ...filters } = readCommunityFeedSelection(url.searchParams);

  try {
    const community = await getCommunityBySlug(slug);
    if (!community) {
      return Response.json({ error: "Community not found" }, { status: 404 });
    }

    // PRIVATE communities are readable only by approved members; answer 404
    // rather than 403 so a guessed slug cannot even confirm existence.
    if (!(await canViewCommunity(community, userId))) {
      return Response.json({ error: "Community not found" }, { status: 404 });
    }

    const page = await getCommunityFeedPage({
      communityId: community.id,
      cursor,
      filters,
      loggedInUserId: userId,
      sort,
    });

    const policy = await promotionPolicy(page.posts, userId);
    const data: PostsPage = {
      nextCursor: page.nextCursor,
      posts: await hydrateViewerPosts(
        postsForReader(page.posts, await explicitContentEnabled(userId)).filter(
          (post) => !policy.suppressed.has(post.id) && !isFeedPromotion(post)
        ),
        userId
      ),
    };

    const headers = userId
      ? { "cache-control": "private, no-cache", vary: "Cookie" }
      : {
          "cache-control": "public, s-maxage=10, stale-while-revalidate=30",
          vary: "Cookie",
        };
    return Response.json(data, { headers });
  } catch (error) {
    logger.error({ error: String(error), slug }, "community feed failed");
    return Response.json({ error: "Couldn't load the feed" }, { status: 500 });
  }
}
