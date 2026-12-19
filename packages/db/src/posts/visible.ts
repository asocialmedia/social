import { and } from "@prisma/orm-postgres/orm-client";

import {
  communityVisibilityWhere,
  visibleAccount,
} from "../communities/visibility";
import prisma from "../prisma";

export interface VisiblePost {
  id: string;
  parentPostId: string | null;
  userId: string;
}

export function findVisiblePost(
  postId: string,
  loggedInUserId: string
): Promise<VisiblePost | null> {
  return prisma.orm.public.Posts.select("id", "parentPostId", "userId")
    .where((post) =>
      and(
        post.id.eq(postId),
        post.moderated.eq(false),
        communityVisibilityWhere(loggedInUserId)(post)
      )
    )
    .first();
}

export async function findVisibleCommentPost(
  commentId: string,
  loggedInUserId: string
): Promise<{ commentUserId: string; postId: string } | null> {
  const comment = await prisma.orm.public.Comments.select("postId", "userId")
    .where((row) =>
      and(
        row.id.eq(commentId),
        row.deleted.eq(false),
        row.user.some(visibleAccount(loggedInUserId))
      )
    )
    .first();
  if (!comment?.userId) {
    return null;
  }
  const post = await prisma.orm.public.Posts.select("id")
    .where((candidate) =>
      and(
        candidate.id.eq(comment.postId),
        candidate.moderated.eq(false),
        communityVisibilityWhere(loggedInUserId)(candidate)
      )
    )
    .first();
  if (!post) {
    return null;
  }
  return { commentUserId: comment.userId, postId: comment.postId };
}

export type PostVisibilityFilter = ReturnType<typeof communityVisibilityWhere>;
