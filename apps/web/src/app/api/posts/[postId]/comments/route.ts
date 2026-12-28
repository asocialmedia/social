import {
  and,
  getCommentDataQuery,
  mapCommentData,
  prisma,
  toPrismaDateTime,
} from "@asm/db";
import type { CommentsPage } from "@asm/db";

import { createComment } from "@/components/comments/data/comment-service";
import { getSessionFromApi } from "@/lib/auth/session";
import { explicitContentEnabled } from "@/lib/posts/explicit-content-enabled";
import {
  findReadableThreadAnchor,
  commentsForReader,
} from "@/lib/posts/reader-content-policy";

export async function POST(
  request: Request,
  ctx: { params: Promise<{ postId: string }> }
) {
  const session = await getSessionFromApi();
  const user = session?.user;
  if (!user) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { postId } = await ctx.params;
  const body = (await request.json()) as {
    content?: string;
    expectedViewerId?: string;
    submissionId?: string;
    mediaIds?: string[];
    parentId?: string;
  };

  if (
    body.expectedViewerId !== undefined &&
    body.expectedViewerId !== user.id
  ) {
    return Response.json({ error: "Account changed" }, { status: 409 });
  }

  try {
    const comment = await createComment({
      submissionId: body.submissionId,
      content: body.content ?? "",
      mediaIds: body.mediaIds,
      parentId: body.parentId,
      postId,
      userId: user.id,
    });
    return Response.json(comment);
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to create comment";
    return Response.json({ error: message }, { status: 400 });
  }
}

// Pagination walks top-level comments (newest first) and pulls in every
// descendant of each loaded top-level comment in the same page, so a thread
// is always fetched atomically. The cursor encodes the (createdAt, id) pair of
// the last top-level comment on the previous page.
const PAGE_SIZE = 25;

interface CommentCursor {
  createdAt: string;
  id: string;
}

export function encodeCommentCursor(comment: {
  createdAt: Date;
  id: string;
}): string {
  return Buffer.from(
    JSON.stringify({
      createdAt: comment.createdAt.toISOString(),
      id: comment.id,
    })
  ).toString("base64url");
}

export function decodeCommentCursor(raw: string | null): CommentCursor | null {
  if (!raw) {
    return null;
  }
  try {
    const decoded = JSON.parse(
      Buffer.from(raw, "base64url").toString("utf-8")
    ) as Partial<CommentCursor>;
    if (
      typeof decoded.createdAt !== "string" ||
      typeof decoded.id !== "string"
    ) {
      return null;
    }
    return { createdAt: decoded.createdAt, id: decoded.id };
  } catch {
    return null;
  }
}

export async function GET(
  request: Request,
  ctx: { params: Promise<{ postId: string }> }
) {
  // Guests can read comments; per-user fields simply resolve to empty.
  const session = await getSessionFromApi();
  const userId = session?.user?.id ?? "";

  const { postId } = await ctx.params;
  // A comment list is derived from its post, so the post's visibility gate must
  // hold first: without it a guessed id read the thread of a post inside a
  // PRIVATE community.
  if (!(await findReadableThreadAnchor(postId, userId))) {
    return Response.json({ error: "Post not found" }, { status: 404 });
  }
  const url = new URL(request.url);
  const cursor = decodeCommentCursor(url.searchParams.get("cursor"));

  let topLevelQuery = getCommentDataQuery(prisma.orm, userId)
    .where((comment) =>
      and(comment.parentId.isNull(), comment.postId.eq(postId))
    )
    .orderBy([
      (comment) => comment.createdAt.desc(),
      (comment) => comment.id.desc(),
    ])
    .limit(PAGE_SIZE + 1);
  if (cursor) {
    // Prisma 8 cursors are keyset seeks built from the values passed in, so
    // the cursor must carry a value for every orderBy column - which the token
    // already encodes. The seek is exclusive, so no .offset(1) hop is needed.
    topLevelQuery = topLevelQuery.cursor({
      createdAt: toPrismaDateTime(new Date(cursor.createdAt)),
      id: cursor.id,
    });
  }
  const topLevelRows = await topLevelQuery.all();
  const topLevel = topLevelRows.map(mapCommentData);

  const hasMore = topLevel.length > PAGE_SIZE;
  const page = hasMore ? topLevel.slice(0, PAGE_SIZE) : topLevel;
  const topLevelIds = page.map((comment) => comment.id);
  const lastTopLevel = page.at(-1);

  const descendants =
    topLevelIds.length > 0
      ? await getCommentDataQuery(prisma.orm, userId)
          .where((comment) =>
            and(comment.postId.eq(postId), comment.rootId.in(topLevelIds))
          )
          .orderBy((comment) => comment.createdAt.asc())
          .all()
          .then((rows) => rows.map(mapCommentData))
      : [];

  const response: CommentsPage = {
    comments: await commentsForReader(
      [...page, ...descendants].map((comment) =>
        userId ? comment : { ...comment, attachments: [] }
      ),
      await explicitContentEnabled(userId)
    ),
    previousCursor:
      hasMore && lastTopLevel ? encodeCommentCursor(lastTopLevel) : null,
  };

  return Response.json(response);
}
