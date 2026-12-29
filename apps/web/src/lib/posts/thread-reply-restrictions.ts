import { replyRestriction } from "@asm/config/post-controls";
import { hydrateViewCounts, prisma } from "@asm/db";
import type { PostData } from "@asm/db";

import { replyLocks } from "@/lib/moderation/post-enforcement";

// rootPostId survives deletion of an intermediate parent. Look up each root
// once per page and send only the restriction, never a private root or its author.
export async function withThreadReplyRestrictions<
  T extends { id: string; rootPostId?: string | null },
>(posts: T[], viewerId: string): Promise<T[]> {
  const roots = new Set<string>();
  const ids = new Set<string>();
  for (const post of posts) {
    if (post.rootPostId && post.rootPostId !== post.id) {
      roots.add(post.rootPostId);
      ids.add(post.id);
      ids.add(post.rootPostId);
    }
  }
  if (!roots.size) {
    return posts;
  }
  const [rows, locks] = await Promise.all([
    prisma.orm.public.Posts.select("id", "userId", "replyPolicy", "moderated")
      .where((post) => post.id.in([...roots]))
      .include("user", (user) =>
        user
          .select("id")
          .include("followsFollows", (follows) =>
            follows.where({ followerId: viewerId }).select("followerId")
          )
      )
      .all(),
    replyLocks(prisma.orm, [...ids]).all(),
  ]);
  const locked = new Set(
    locks.map(({ target }) => target.slice(target.indexOf(":") + 1))
  );
  const restrictions = new Map(
    rows.map((root) => [
      root.id,
      root.moderated
        ? "Post unavailable"
        : replyRestriction(
            {
              userId: root.userId,
              replyPolicy: root.replyPolicy,
              user: { followers: root.user?.followsFollows },
            },
            viewerId
          ),
    ])
  );
  return posts.map((post) => {
    const rootId = post.rootPostId;
    if (!rootId || rootId === post.id) {
      return post;
    }
    const restriction =
      locked.has(post.id) || locked.has(rootId)
        ? "Replies are locked for this post."
        : restrictions.get(rootId);
    return {
      ...post,
      threadReplyRestriction:
        restriction === undefined ? "Post unavailable" : restriction,
    };
  });
}

export async function hydrateViewerPosts<T extends PostData>(
  posts: T[],
  viewerId: string
) {
  return hydrateViewCounts(await withThreadReplyRestrictions(posts, viewerId));
}
