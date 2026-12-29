import { and } from "@asm/db";
import type { PrismaOrm, PrismaTransaction } from "@asm/db";

export async function lockPostModeration(tx: PrismaTransaction, id: string) {
  await tx.orm.public.Posts.select("id").where({ id }).forUpdate().first();
}
export async function hasCasePostAction(
  tx: PrismaTransaction,
  id: string,
  action: "remove" | "sensitive" = "remove"
) {
  return Boolean(
    await tx.orm.public.SafetyCases.select("id")
      .where((row) =>
        and(
          row.target.in([`post:${id}`, `communityPost:${id}`, `gust:${id}`]),
          row.status.neq("reversed"),
          row.events.some((event) => event.action.eq(action))
        )
      )
      .first()
  );
}

export function replyLocks(orm: PrismaOrm, ids: string[]) {
  return orm.public.SafetyCases.select("target").where((row) =>
    and(
      row.target.in(
        ids.flatMap((key) =>
          ["post", "communityPost", "gust"].map((kind) => `${kind}:${key}`)
        )
      ),
      row.status.in(["locked", "appealed", "withdrawn", "upheld"]),
      row.events.some((event) => event.action.eq("lockReplies"))
    )
  );
}

// Readers and moderation writers serialize on the same post before changing a thread.
export async function requireOpenReplies(
  tx: PrismaTransaction,
  id: string,
  viewerId: string
) {
  const post = await tx.orm.public.Posts.select(
    "moderated",
    "userId",
    "replyPolicy",
    "rootPostId",
    "communityId"
  )
    .where({ id })
    .forUpdate()
    .first();
  if (!post || post.moderated) {
    throw new Error("Post unavailable");
  }
  const ids = post.rootPostId ? [id, post.rootPostId] : [id];
  const locked = await replyLocks(tx.orm, ids).first();
  if (locked) {
    throw new Error("Replies are locked for this post.");
  }
  await checkReplyPolicy(tx, post, viewerId);
  if (post.rootPostId && post.rootPostId !== id) {
    const root = await tx.orm.public.Posts.select(
      "userId",
      "replyPolicy",
      "moderated"
    )
      .where({ id: post.rootPostId })
      .forUpdate()
      .first();
    if (!root || root.moderated) {
      throw new Error("Post unavailable");
    }
    await checkReplyPolicy(tx, root, viewerId);
  }
  return post;
}

async function checkReplyPolicy(
  tx: PrismaTransaction,
  post: { replyPolicy: string; userId: string },
  viewerId: string
) {
  if (post.replyPolicy === "closed") {
    throw new Error("Replies and Eddies are off.");
  }
  if (post.replyPolicy === "followers" && post.userId !== viewerId) {
    const follows = await tx.orm.public.Follows.select("followingId")
      .where({ followerId: viewerId, followingId: post.userId })
      .first();
    if (!follows) {
      throw new Error(
        "Only followers of the author can reply or leave an Eddie."
      );
    }
  }
}
