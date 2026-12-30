import type { BookmarkCountInfo } from "@asm/db";
import { prisma } from "@asm/db";

// A viewer has at most one bookmark per post. Return at most two native
// totals instead of hydrating all of their bookmarks and post relations.
export async function getBookmarkCounts(
  userId: string
): Promise<BookmarkCountInfo> {
  const [nativeCounts, worldCount, hnBookmarks, lemmyCount, externalBookmarks] =
    await Promise.all([
      prisma.orm.public.Posts.where((post) =>
        post.bookmarks.some((bookmark) => bookmark.userId.eq(userId))
      )
        .groupBy("isGust")
        .aggregate((aggregate) => ({ count: aggregate.count() }))
        .catch(() => []),
      prisma.orm.public.WorldBookmark.where({ userId })
        .aggregate((a) => ({ count: a.count() }))
        .then((result) => result.count)
        .catch(() => 0),
      prisma.orm.public.HNBookmark.where({ userId })
        .aggregate((aggregate) => ({ count: aggregate.count() }))
        .then((result) => result.count)
        .catch(() => 0),
      prisma.orm.public.LemmyBookmark.where({ userId })
        .aggregate((a) => ({ count: a.count() }))
        .then((result) => result.count)
        .catch(() => 0),
      prisma.orm.public.ExternalEngagements.where({
        bookmarked: true,
        userId,
      })
        .aggregate((aggregate) => ({ count: aggregate.count() }))
        .then((result) => result.count)
        .catch(() => 0),
    ]);

  const gustCount = nativeCounts.find((row) => row.isGust)?.count ?? 0;
  const postCount =
    (nativeCounts.find((row) => !row.isGust)?.count ?? 0) + externalBookmarks;
  const hnCount = hnBookmarks + worldCount;
  // The navigation badge excludes Gusts, which has its own tab.
  return {
    gustCount,
    hnCount,
    lemmyCount,
    postCount,
    totalCount: postCount + hnCount + lemmyCount,
  };
}
