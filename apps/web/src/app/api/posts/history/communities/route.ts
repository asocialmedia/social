import {
  and,
  communityContentVisibilityWhere,
  getPostDataQuery,
  mapPostData,
  prisma,
} from "@asm/db";

import { getSessionFromApi } from "@/lib/auth/session";
import { postContentReadable } from "@/lib/posts/reader-content-policy";

const headers = { "Cache-Control": "private, no-store" };

// One bounded read for the in-memory trail. Never return an excerpt from a
// mature community, even to readers who have opted into explicit content.
export async function GET(request: Request) {
  const session = await getSessionFromApi();
  const viewer = session?.user.id;
  if (!viewer) {
    return Response.json({ error: "Unauthorized" }, { status: 401, headers });
  }
  const ids = new URL(request.url).searchParams.getAll("postId");
  if (
    !ids.length ||
    ids.length > 12 ||
    ids.some((id) => !id || id.length > 128)
  ) {
    return Response.json(
      { error: "Invalid post IDs" },
      { status: 400, headers }
    );
  }
  const readable = communityContentVisibilityWhere(viewer);
  const rows = await getPostDataQuery(prisma.orm, viewer)
    .where((post) =>
      and(
        post.id.in(ids),
        post.moderated.eq(false),
        post.explicitContent.eq(false),
        post.community.some((community) =>
          and(community.mature.eq(false), readable(community))
        )
      )
    )
    .all();
  const posts = rows.map(mapPostData).flatMap((post) =>
    post.community && postContentReadable(post, false)
      ? [
          {
            id: post.id,
            slug: post.community.slug,
            title: post.content.trim().slice(0, 120) || "Community post",
          },
        ]
      : []
  );
  return Response.json({ viewer, posts }, { headers });
}
