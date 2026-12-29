import { getCommentDataQuery, mapCommentData, prisma } from "@asm/db";
import { z } from "zod";

import { explicitContentEnabled } from "./explicit-content-enabled";
import { commentsForReader, postsForReader } from "./reader-content-policy";
import { withThreadReplyRestrictions } from "./thread-reply-restrictions";

const contentSchema = z.looseObject({
  content: z.string().default(""),
  deleted: z.boolean().default(false),
  explicitContent: z.boolean().optional(),
  id: z.string(),
  moderated: z.boolean().optional(),
  rootPostId: z.string().nullish(),
  semanticTags: z.array(z.string()).nullable().optional(),
});

const commentNotification = z.object({
  id: z.string().min(1),
  submissionId: z.unknown().optional(),
});
const receipt = z.uuidv4();

interface CommentEvent {
  kind: "comment.created" | "comment.deleted";
  postId: string;
}

async function commentForSubscriber(
  payload: unknown,
  viewerId: string,
  event: CommentEvent
) {
  // A publisher's projection carries its own votes, relationships and media.
  // Only use its ID to retrieve the current row through the list's visibility query.
  const notification = commentNotification.safeParse(payload);
  if (!notification.success || !viewerId) {
    return null;
  }
  const row = await getCommentDataQuery(prisma.orm, viewerId)
    .where({ id: notification.data.id, postId: event.postId })
    .first();
  if (!row || row.deleted !== (event.kind === "comment.deleted")) {
    return null;
  }
  const [comment] = await commentsForReader(
    [mapCommentData(row)],
    await explicitContentEnabled(viewerId)
  );
  if (event.kind === "comment.created" && comment.userId === viewerId) {
    const submissionId = receipt.safeParse(notification.data.submissionId);
    if (submissionId.success) {
      return { ...comment, submissionId: submissionId.data };
    }
  }
  return comment;
}

export async function threadStreamContent(
  payload: unknown,
  viewerId: string,
  comment: CommentEvent | false
) {
  if (comment) {
    return commentForSubscriber(payload, viewerId, comment);
  }
  const parsed = contentSchema.safeParse(payload);
  if (!parsed.success) {
    return null;
  }
  const includeExplicit = await explicitContentEnabled(viewerId);
  const parentPost = contentSchema
    .nullable()
    .optional()
    .safeParse(parsed.data.parentPost);
  if (!parentPost.success) {
    return null;
  }
  const visible = postsForReader(
    [{ ...parsed.data, parentPost: parentPost.data }],
    includeExplicit
  );
  const [response] = await withThreadReplyRestrictions(visible, viewerId);
  return response ?? null;
}
