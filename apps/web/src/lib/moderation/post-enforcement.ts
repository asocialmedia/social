import { and } from "@asm/db";
import type { PrismaTransaction } from "@asm/db";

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

// Readers and moderation writers serialize on the same post before changing a thread.
export async function requireOpenReplies(tx: PrismaTransaction, id: string) {
  const post = await tx.orm.public.Posts.select(
    "moderated",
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
  const locked = await tx.orm.public.SafetyCases.select("id")
    .where((row) =>
      and(
        row.target.in(
          ids.flatMap((key) =>
            ["post", "communityPost", "gust"].map((kind) => `${kind}:${key}`)
          )
        ),
        row.status.in(["locked", "appealed", "withdrawn", "upheld"]),
        row.events.some((event) => event.action.eq("lockReplies"))
      )
    )
    .first();
  if (locked) {
    throw new Error("Replies are locked for this post.");
  }
  return post;
}
