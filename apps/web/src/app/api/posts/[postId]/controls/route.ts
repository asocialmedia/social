import {
  countWords,
  GUST_CAPTION_MAX_CHARS,
  GUST_CAPTION_MAX_WORDS,
} from "@asm/auth/validation";
import { editUnavailable, POST_TEXT_LIMIT } from "@asm/config/post-controls";
import {
  and,
  communityVisibilityWhere,
  consumeRateLimit,
  enqueuePostAnalyze,
  fromPrismaDateTime,
  hasSafetyRestriction,
  lockActiveAccount,
  prisma,
  toPrismaDateTime,
} from "@asm/db";
import { revalidateTag } from "next/cache";
import { z } from "zod";

import { getSessionFromApi } from "@/lib/auth/session";
import { publishFeedChange } from "@/lib/posts/publish-feed-change";

const changes = z
  .object({
    content: z.string().trim().min(1).max(POST_TEXT_LIMIT).optional(),
    editCount: z.number().int().nonnegative().optional(),
    replyPolicy: z.enum(["everyone", "followers", "closed"]).optional(),
  })
  .strict();

function failure(error: string, status = 400) {
  return Response.json({ error }, { status });
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ postId: string }> }
) {
  const session = await getSessionFromApi();
  const userId = session?.user?.id;
  if (!userId) {
    return failure("Unauthorized", 401);
  }
  const { postId } = await context.params;
  const parsed = changes.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return failure("Check your post text and reply settings.");
  }
  const { content, editCount, replyPolicy } = parsed.data;
  if (!content && !replyPolicy) {
    return failure("Nothing to update");
  }
  const rate = await consumeRateLimit({
    bucket: "post-controls",
    identifier: userId,
    limit: 40,
    windowSeconds: 600,
  });
  if (!rate.allowed) {
    return failure("Too many changes. Try again later.", 429);
  }
  const result = await prisma.transaction(async (tx) => {
    if (!(await lockActiveAccount(tx, userId))) {
      return failure("Account unavailable", 403);
    }
    const post = await tx.orm.public.Posts.select(
      "id",
      "content",
      "createdAt",
      "editCount",
      "editedAt",
      "replyPolicy",
      "isGust",
      "moderated",
      "parentPostId",
      "externalParentId",
      "communityId",
      "embeds"
    )
      .where((row) =>
        and(
          row.id.eq(postId),
          row.userId.eq(userId),
          communityVisibilityWhere(userId)(row)
        )
      )
      .forUpdate()
      .first();
    if (!post) {
      return failure("Post not found", 404);
    }
    const editing = content !== undefined && content !== post.content;
    if (editing) {
      if (editCount !== post.editCount) {
        return failure("This post has changed. Refresh before editing.", 409);
      }
      const reason = editUnavailable({
        ...post,
        createdAt: fromPrismaDateTime(post.createdAt),
      });
      if (reason) {
        return failure(reason, 403);
      }
      if (
        post.isGust &&
        (content.length > GUST_CAPTION_MAX_CHARS ||
          countWords(content) > GUST_CAPTION_MAX_WORDS)
      ) {
        return failure(
          "Gust captions can have up to 150 words and 900 characters."
        );
      }
      if (
        await hasSafetyRestriction(
          userId,
          [
            post.parentPostId || post.externalParentId
              ? "restrictComments"
              : "restrictPosting",
            ...(post.communityId ? ["restrictCommunity" as const] : []),
          ],
          new Date(),
          tx.orm
        )
      ) {
        return failure(
          "Posting is temporarily restricted. See Account status.",
          403
        );
      }
    }
    // Keep explicitly attached stories and previews for links still present. Never fetch arbitrary links while holding the post lock.
    const embeds =
      editing && Array.isArray(post.embeds)
        ? post.embeds.filter(
            (item) =>
              item &&
              typeof item === "object" &&
              ("worldSource" in item ||
                ("url" in item &&
                  typeof item.url === "string" &&
                  content.includes(item.url)))
          )
        : undefined;
    const updated = await tx.orm.public.Posts.select(
      "id",
      "content",
      "editCount",
      "editedAt",
      "replyPolicy",
      "embeds"
    )
      .where({ id: postId })
      .updateFirst({
        replyPolicy: replyPolicy ?? post.replyPolicy,
        ...(editing
          ? {
              content,
              editCount: post.editCount + 1,
              editedAt: toPrismaDateTime(new Date()),
              embedding: [],
              embeddingModel: null,
              embeddingFingerprint: null,
              ...(embeds ? { embeds } : {}),
            }
          : {}),
      });
    if (!updated) {
      return failure("Post not found", 404);
    }
    return {
      editing,
      post: {
        ...updated,
        editedAt: updated.editedAt
          ? fromPrismaDateTime(updated.editedAt)
          : null,
      },
    };
  });
  if (result instanceof Response) {
    return result;
  }
  revalidateTag("og-post-card", { expire: 0 });
  if (result.editing) {
    try {
      await enqueuePostAnalyze(postId, { editCount: result.post.editCount });
    } catch (error) {
      console.error("Failed to enqueue edited post classification", error);
    }
  }
  await publishFeedChange();
  return Response.json({ post: result.post });
}
