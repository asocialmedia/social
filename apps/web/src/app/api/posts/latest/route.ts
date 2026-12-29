import {
  and,
  communityVisibilityWhere,
  getNotInterestedPostIds,
  getPostDataQuery,
  getSubscribedCommunityIds,
  mapPostData,
  networkLanguageMatches,
  or,
  prisma,
  toPrismaDateTime,
  readNetworkPreferences,
} from "@asm/db";
import type { PostsPage } from "@asm/db";
import {
  defaultNetworkPreferences,
  feedHistoryStart,
} from "@asm/protocols/discovery";

import { getSessionFromApi } from "@/lib/auth/session";
import { hydrateViewerPosts } from "@/lib/posts/thread-reply-restrictions";
import { filterNetworkFeed } from "@/lib/recommendations/filter-network-feed";

const TAKE_PATTERN = /^[1-9]\d*$/;
const PAGE_SIZE = 20;

export async function GET(request: Request) {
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
      "latest"
    );
  }
  const session = await getSessionFromApi();
  const userId = session?.user?.id ?? "";
  const archive = url.searchParams.get("archive") === "1";
  const cursor = url.searchParams.get("cursor") || undefined;
  const excludeModerated = url.searchParams.get("excludeModerated") === "1";
  const takeValue = url.searchParams.get("take");
  const requestedTake =
    takeValue && TAKE_PATTERN.test(takeValue)
      ? Math.trunc(Number(takeValue))
      : 0;
  const pageSize =
    requestedTake > 0 ? Math.min(requestedTake, PAGE_SIZE) : PAGE_SIZE;

  const settings = userId ? await readNetworkPreferences(userId) : null;
  const preferences = settings?.preferences ?? defaultNetworkPreferences();
  const excludeExplicit = !preferences.showExplicitContent;

  // Latest is the global timeline: global posts (communityId null, which
  // includes reshares) plus the posts of communities the viewer subscribes to,
  // interleaved by time. Native community posts never appear here unless the
  // viewer opted in, and the subscriber lookup already restricts to communities
  // the viewer may currently read.
  const subscribedCommunityIds = userId
    ? await getSubscribedCommunityIds(userId)
    : [];
  const [blocks, hidden] = await Promise.all([
    archive && userId
      ? prisma.orm.public.Blocks.select("blockerId", "blockedId")
          .where((block) =>
            or(block.blockerId.eq(userId), block.blockedId.eq(userId))
          )
          .all()
      : [],
    archive && userId ? getNotInterestedPostIds(userId) : [],
  ]);
  const blocked = blocks.map((block) =>
    block.blockerId === userId ? block.blockedId : block.blockerId
  );
  const visibility = communityVisibilityWhere(userId);
  const notBefore = toPrismaDateTime(
    new Date(
      feedHistoryStart(
        archive && url.searchParams.get("mode") === "personalized"
          ? "personalized"
          : "latest"
      )
    )
  );
  let query = getPostDataQuery(prisma.orm, userId)
    .where((post) => {
      const filters: ReturnType<typeof visibility>[] = [
        post.isGust.eq(false),
        post.createdAt.gte(notBefore),
      ];
      if (archive || excludeModerated) {
        filters.push(post.moderated.eq(false));
      }
      if (archive) {
        filters.push(
          visibility(post),
          post.user.some((author) => author.banned.eq(false))
        );
      }
      if (blocked.length) {
        filters.push(post.userId.notIn(blocked));
      }
      if (hidden.length) {
        filters.push(post.id.notIn(hidden));
      }
      if (excludeExplicit) {
        filters.push(post.explicitContent.eq(false));
      }
      if (subscribedCommunityIds.length > 0) {
        filters.push(
          or(
            post.communityId.isNull(),
            post.communityId.in(subscribedCommunityIds)
          )
        );
      } else {
        filters.push(post.communityId.isNull());
      }
      return and(...filters);
    })
    .orderBy([(post) => post.createdAt.desc(), (post) => post.id.desc()]);
  if (cursor) {
    // Prisma 8 cursors are keyset seeks built from the values passed in, so
    // every orderBy column needs one: the anchor's createdAt is read back here
    // because the feed cursor only carries a post id. The seek is exclusive, so
    // no .offset(1) hop is needed. A vanished anchor (deleted or moderated
    // mid-scroll) restarts from the top rather than 500ing the scroll.
    const anchor = await prisma.orm.public.Posts.select("createdAt")
      .where({ id: cursor })
      .first();
    if (anchor) {
      query = query.cursor({ createdAt: anchor.createdAt, id: cursor });
    }
  }
  const postRows = await query.limit(pageSize + 1).all();
  const posts = postRows.map(mapPostData);

  const hydrated = await hydrateViewerPosts(posts.slice(0, pageSize), userId);
  const data: PostsPage = {
    nextCursor:
      posts.length > pageSize ? (posts[pageSize - 1]?.id ?? null) : null,
    posts: await filterNetworkFeed(
      archive
        ? hydrated.filter((post) =>
            networkLanguageMatches(
              post.content,
              [],
              preferences.contentLanguages ?? [preferences.language]
            )
          )
        : hydrated,
      userId
    ),
  };
  const responseHeaders = userId
    ? { "cache-control": "private, no-cache", vary: "Cookie" }
    : {
        "cache-control": "private, no-store",
        vary: "Cookie",
      };

  return Response.json(data, { headers: responseHeaders });
}
