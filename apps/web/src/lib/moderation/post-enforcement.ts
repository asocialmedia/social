import { and, rawQuery } from "@asm/db";
import type { PrismaTransaction } from "@asm/db";

export async function lockPostModeration(tx: PrismaTransaction, id: string) {
  await rawQuery<{ id: string }>(
    "SELECT id FROM posts WHERE id=$1 FOR UPDATE",
    [id],
    { id: "pg/text@1" },
    tx
  );
}
export async function hasCaseRemoval(tx: PrismaTransaction, id: string) {
  return Boolean(
    await tx.orm.public.SafetyCases.select("id")
      .where((row) =>
        and(
          row.target.in([`post:${  id}`, `communityPost:${  id}`, `gust:${  id}`]),
          row.status.neq("reversed"),
          row.events.some((event) => event.action.eq("remove"))
        )
      )
      .first()
  );
}
