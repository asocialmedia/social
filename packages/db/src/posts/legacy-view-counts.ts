import sqlSource from "../../sql/posts/legacy-view-counts.sql" with { type: "text" };
import { rawExecute } from "../messages/infrastructure/raw-sql";
import { readSqlBundle } from "../messages/infrastructure/sql-template";
import type { PrismaTransaction } from "../prisma";

const { legacyViewCounts } = readSqlBundle(sqlSource, {
  legacyViewCounts: ["increment"],
} as const);

export async function incrementLegacyPostViewCount(
  transaction: PrismaTransaction,
  postId: string,
  delta: number
): Promise<number> {
  const result = await rawExecute(
    legacyViewCounts.increment,
    [delta, postId],
    transaction
  );
  return result.affectedRows;
}
