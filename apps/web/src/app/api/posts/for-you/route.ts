import {
  and,
  communityVisibilityWhere,
  getPersonalizedFeedPage,
  preparePersonalizedFeed,
  registerFeedActivity,
  getPostDataQuery,
  mapPostData,
  prisma,
  toPrismaDateTime,
} from "@asm/db";
import type { PostsPage } from "@asm/db";
import { feedHistoryStart } from "@asm/protocols/discovery";
import { after } from "next/server";

import { getSessionFromApi } from "@/lib/auth/session";
import { hydrateViewerPosts } from "@/lib/posts/thread-reply-restrictions";
import { filterNetworkFeed } from "@/lib/recommendations/filter-network-feed";
import { networkFeedContext } from "@/lib/recommendations/network-context";

// A valid take value is a positive integer only (no partial-prefix parsing).
const TAKE_PATTERN = /^[1-9]\d*$/;

// Prisma rejects cursors whose row no longer exists (P2025). A feed cursor can
// outlive its post — deleted between pages, or moderated away — and a stale
// anchor must degrade to a fresh page instead of 500ing the scroll.
function isMissingCursorError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === "P2025"
  );
}

async function queryArchivePosts(
  userId: string,
  excludeModerated: boolean,
  cursor: string | undefined,
  limit: number,
  excludeExplicit = true
) {
  const visibility = communityVisibilityWhere(userId);
  const notBefore = toPrismaDateTime(
    new Date(feedHistoryStart("personalized"))
  );
  let query = getPostDataQuery(prisma.orm, userId)
    .where((post) => {
      const filters = [
        post.isGust.eq(false),
        visibility(post),
        post.createdAt.gte(notBefore),
      ];
      if (excludeModerated) {
        filters.push(post.moderated.eq(false));
      }
      if (excludeExplicit) {
        filters.push(post.explicitContent.eq(false));
      }
      if (userId) {
        filters.push(post.userId.neq(userId));
      }
      return and(...filters);
    })
    .orderBy([(post) => post.createdAt.desc(), (post) => post.id.desc()]);
  if (cursor) {
    // Prisma 8 cursors are keyset seeks built from the values passed in, so
    // every orderBy column needs one: the anchor's createdAt is read back here
    // because the feed cursor only carries a post id. The seek is exclusive,
    // so no .offset(1) hop is needed. A vanished anchor (deleted or moderated
    // mid-scroll) degrades to a fresh first page instead of 500ing the scroll.
    const anchor = await prisma.orm.public.Posts.select("createdAt")
      .where({ id: cursor })
      .first();
    if (!anchor) {
      return null;
    }
    query = query.cursor({ createdAt: anchor.createdAt, id: cursor });
  }
  const rows = await query.limit(limit).all();
  return rows.map(mapPostData);
}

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
      "personalized"
    );
  }
  const session = await getSessionFromApi();
  const userId = session?.user?.id ?? "";
  const cursor = url.searchParams.get("cursor") || undefined;
  // "Related / more from" surfaces opt out of moderated posts so their compact
  // cards never show a moderation row; the main feed still returns them.
  const excludeModerated = url.searchParams.get("excludeModerated") === "1";
  // Validate the whole take value, accept only a positive integer, cap at 20,
  // default malformed to 20.
  const takeValue = url.searchParams.get("take");
  const requestedTake =
    takeValue && TAKE_PATTERN.test(takeValue)
      ? Math.trunc(Number(takeValue))
      : 0;
  const pageSize = requestedTake > 0 ? Math.min(requestedTake, 20) : 20;

  const network = userId ? await networkFeedContext(userId) : null;
  const excludeExplicit = !network?.preferences.showExplicitContent;

  // Personalization serves ranked candidate slices for signed-in users.
  // When cursor is undefined or begins with "fyp.", we serve from the ranked pool.
  // Once the ranked pool is exhausted, the cursor transitions to "exp." or post ID,
  // continuing into older eligible posts in chronological order.
  let data: PostsPage | null = null;
  if (userId && (!cursor || cursor.startsWith("fyp."))) {
    const options = {
      cursor,
      excludeExplicit,
      excludeModerated,
      includeVisited: true,
      networkProfile: network?.profile,
      networkScope: network
        ? `${network.selected.id}:${network.revision}`
        : undefined,
      pageSize,
      userId,
    };
    const ranked = await getPersonalizedFeedPage(options);
    const since = feedHistoryStart("personalized");
    const personalized = {
      ...ranked,
      posts: ranked.posts.filter((post) => post.createdAt.getTime() >= since),
    };
    if (
      (cursor || process.env.ASM_FEED_REFRESH === "1") &&
      personalized.posts.length &&
      process.env.ASM_SCHEDULER_URL &&
      process.env.ASM_SCHEDULER_TOKEN
    ) {
      after(async () => {
        const prepare =
          process.env.ASM_FEED_REFRESH === "1"
            ? registerFeedActivity
            : preparePersonalizedFeed;
        await prepare(options).catch(() => false);
      });
    }
    if (personalized.posts.length > 0) {
      let { posts } = personalized;
      let nextCursor = personalized.nextCursor ?? personalized.anchorCursor;

      // If the ranked pool is smaller than a full page, continue directly
      // into the chronological archive so Explore and Home do not render a
      // sparse page when older eligible posts still exist.
      if (
        posts.length < pageSize &&
        personalized.nextCursor?.startsWith("exp.")
      ) {
        const chronologicalCursor =
          personalized.nextCursor.slice(4) || undefined;
        const fallbackPosts =
          (await queryArchivePosts(
            userId,
            excludeModerated,
            chronologicalCursor,
            pageSize - posts.length + 1,
            excludeExplicit
          )) ??
          (await queryArchivePosts(
            userId,
            excludeModerated,
            undefined,
            pageSize - posts.length + 1,
            excludeExplicit
          )) ??
          [];
        const seenPostIds = new Set(posts.map((post) => post.id));
        const fillPosts = fallbackPosts.filter(
          (post) => !seenPostIds.has(post.id)
        );
        posts = [...posts, ...fillPosts.slice(0, pageSize - posts.length)];
        nextCursor =
          fillPosts.length > pageSize - personalized.posts.length
            ? (fillPosts[pageSize - personalized.posts.length - 1]?.id ?? null)
            : null;
      }

      data = {
        nextCursor,
        posts: await hydrateViewerPosts(posts, userId),
      };
    }
  }

  if (!data) {
    // Guests, cursor pages beyond the candidate pool, and cold-start fallbacks
    // stream remaining eligible posts chronologically.
    const rawCursor =
      cursor && cursor.startsWith("exp.")
        ? cursor.slice(4) || undefined
        : cursor;

    let posts: Awaited<ReturnType<typeof queryArchivePosts>>;
    try {
      posts = await queryArchivePosts(
        userId,
        excludeModerated,
        rawCursor,
        pageSize + 1,
        excludeExplicit
      );
    } catch (error) {
      if (!isMissingCursorError(error)) {
        throw error;
      }
      // The anchor post vanished mid-scroll; restart the feed from the top
      // rather than failing the request.
      posts = await queryArchivePosts(
        userId,
        excludeModerated,
        undefined,
        pageSize + 1,
        excludeExplicit
      );
    }

    if (posts === null) {
      posts =
        (await queryArchivePosts(
          userId,
          excludeModerated,
          undefined,
          pageSize + 1,
          excludeExplicit
        )) ?? [];
    }

    const hydrated = await hydrateViewerPosts(posts.slice(0, pageSize), userId);
    data = {
      nextCursor: posts.length > pageSize ? posts[pageSize - 1].id : null,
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
    { ...data, posts: await filterNetworkFeed(data.posts, userId) },
    { headers: responseHeaders }
  );
}
