import {
  and,
  communityVisibilityWhere,
  getPostDataQuery,
  hydrateViewCounts,
  mapPostData,
  prisma,
  toPrismaDateTime,
} from "@asm/db";
import type { PostsPage } from "@asm/db";
import {
  encodeTrendingCursor,
  fetchTrendingSnapshotPage,
  isTrendingSnapshotCursor,
} from "@asm/db/recommendation/trending-snapshot";
import { feedHistoryStart } from "@asm/protocols/discovery";

import { getSessionFromApi } from "@/lib/auth/session";
import { isTrendingPost } from "@/lib/posts/trending-eligibility";
import { filterNetworkFeed } from "@/lib/recommendations/filter-network-feed";

export async function GET(request: Request) {
  // Guests can browse the public feed; per-user fields simply resolve to empty.

  const url = new URL(request.url);
  if (url.searchParams.has("network")) {
    const { networkNativeFeed } =
      await import("@/lib/recommendations/network-native-feed");
    return networkNativeFeed(
      request,
      async () => {
        const session = await getSessionFromApi();
        return session?.user?.id ?? "";
      },
      "trending"
    );
  }
  const session = await getSessionFromApi();
  const userId = session?.user?.id ?? "";
  const cursor = url.searchParams.get("cursor") || undefined;
  // Explore opts out of moderated posts so its compact cards never show a
  // moderation row; the home feed still returns them.
  const excludeModerated = url.searchParams.get("excludeModerated") === "1";
  const pageSize = 20;

  // Primary path: the worker-published ZSET snapshot. A cursor pins one
  // generation, so a scroll keeps reading a frozen ranking even while newer
  // snapshots rotate in - no mid-scroll duplicates or skips like the old
  // order-by-a-mutating-column pagination had. Anything that went missing
  // from Postgres (deleted/moderated since publish) is filtered here and its
  // slot simply advances the cursor.
  const visibility = communityVisibilityWhere(userId);
  const notBefore = toPrismaDateTime(new Date(feedHistoryStart("trending")));

  let data: PostsPage | null = null;
  try {
    const snapshot = await fetchTrendingSnapshotPage({
      cursorRaw: cursor,
      pageSize,
    });
    if (snapshot) {
      const ids = snapshot.entries.map((entry) => entry.id);
      const postRows = await getPostDataQuery(prisma.orm, userId)
        .where((post) =>
          and(
            post.id.in(ids),
            post.isGust.eq(false),
            post.createdAt.gte(notBefore),
            post.rootPostId.isNull(),
            visibility(post)
          )
        )
        .all();
      const rows = postRows.map(mapPostData);
      const byId = new Map(rows.map((row) => [row.id, row]));

      const served: {
        entry: (typeof snapshot.entries)[number];
        row: PostRow;
      }[] = [];
      let consumedUpTo = -1;
      for (const [index, entry] of snapshot.entries.entries()) {
        if (served.length === pageSize) {
          break;
        }
        consumedUpTo = index;
        const row = byId.get(entry.id);
        // Vanished or newly moderated since the snapshot was published.
        if (!row || (excludeModerated && row.moderated)) {
          continue;
        }
        served.push({ entry, row });
      }

      const hydrated = await hydrateViewCounts(served.map((item) => item.row));
      const lastServed = served.at(-1);
      // Filtered entries shrink the page below pageSize without meaning the
      // feed is over - as long as something was served and the pinned
      // snapshot (or its overfetch slice) may hold more, keep paginating.
      const mightContinue =
        consumedUpTo < snapshot.entries.length - 1 || snapshot.possiblyMore;
      let nextCursor: string | null = null;
      if (lastServed !== undefined && mightContinue) {
        nextCursor = encodeTrendingCursor({
          generation: snapshot.generation,
          postId: lastServed.entry.id,
          score: lastServed.entry.score,
        });
      } else if (lastServed !== undefined) {
        // When active snapshot window ends, check if older/expired posts exist
        // so they appear at the bottom of trending rather than being hidden.
        const hasMoreExpired = await prisma.orm.public.Posts.select("id")
          .where((post) =>
            and(
              post.id.notIn(ids),
              post.isGust.eq(false),
              post.createdAt.gte(notBefore),
              post.rootPostId.isNull(),
              ...(excludeModerated ? [post.moderated.eq(false)] : []),
              visibility(post)
            )
          )
          .first();
        if (hasMoreExpired) {
          nextCursor = `exp.${lastServed.entry.id}`;
        }
      }

      if (hydrated.length > 0 || nextCursor) {
        data = { nextCursor, posts: hydrated };
      }
      // Otherwise: unusable slice -> fall through to live Postgres below.
    }
  } catch {
    // Snapshot trouble (Redis down, bad generation) must never take the
    // trending feed down; the live ordering below is the safety net.
    data = null;
  }

  if (!data) {
    // No snapshot yet (fresh deploy), expired generation, Redis outage, or an
    // unservable slice: rank directly against the persisted scores.
    // A snapshot-scheme cursor (tz1...) is not a post id: when its pinned
    // generation expired mid-scroll, restart live ordering from the top
    // instead of handing Prisma a nonexistent cursor anchor and failing.
    let liveCursor = isTrendingSnapshotCursor(cursor) ? undefined : cursor;
    if (liveCursor && liveCursor.startsWith("exp.")) {
      liveCursor = liveCursor.slice(4) || undefined;
    }

    let liveQuery = getPostDataQuery(prisma.orm, userId)
      .where((post) =>
        and(
          post.isGust.eq(false),
          post.createdAt.gte(notBefore),
          ...(excludeModerated ? [post.moderated.eq(false)] : []),
          post.rootPostId.isNull(),
          visibility(post)
        )
      )
      .orderBy([(post) => post.trendingScore.desc(), (post) => post.id.desc()]);
    if (liveCursor) {
      // Prisma 8 cursors are keyset seeks: the boundary is built from the
      // values handed to .cursor(), so every orderBy column needs one and the
      // cursor row is already excluded (no .offset(1) hop). The feed cursor
      // only carries a post id, so the anchor's score is read back here. A
      // vanished anchor (deleted or moderated since the last page) restarts
      // from the top of the ranking rather than 500ing the scroll.
      const anchor = await prisma.orm.public.Posts.select("id", "trendingScore")
        .where({ id: liveCursor })
        .first();
      if (anchor) {
        liveQuery = liveQuery.cursor({
          id: anchor.id,
          trendingScore: anchor.trendingScore,
        });
      }
    }
    const postRows = await liveQuery.limit(pageSize + 1).all();
    const posts = postRows.map(mapPostData);

    const hydrated = await hydrateViewCounts(posts.slice(0, pageSize));
    data = {
      nextCursor:
        posts.length > pageSize ? (posts[pageSize - 1]?.id ?? null) : null,
      posts: hydrated,
    };
  }

  const responseHeaders = userId
    ? { "cache-control": "private, no-cache", vary: "Cookie" }
    : {
        "cache-control": "private, no-store",
        vary: "Cookie",
      };

  return Response.json(
    {
      ...data,
      posts: await filterNetworkFeed(data.posts.filter(isTrendingPost), userId),
    },
    { headers: responseHeaders }
  );
}

type PostRow = ReturnType<typeof mapPostData>;
