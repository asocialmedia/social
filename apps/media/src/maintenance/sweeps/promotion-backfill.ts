import {
  and,
  cacheRedis,
  communityVisibilityWhere,
  prisma,
  promotionDecisionKey,
  recordPromotionObservations,
  toPrismaDateTime,
} from "@asm/db";

import {
  classifyPromotions,
  promotionInput,
} from "../../analyze/classification/promotion";

// Resume a bounded public-inventory scan after restarts, independently of the
// CLEF completion marker and without recharging the image or language models.
export async function promotionBackfill() {
  const cursorKey = "promotion:v2:backfill";
  const cursor = await cacheRedis.get(cursorKey);
  const since = toPrismaDateTime(new Date(Date.now() - 93 * 86_400_000));
  const rows = await prisma.orm.public.Posts.select(
    "id",
    "userId",
    "content",
    "embeds"
  )
    .include("postMedias", (media) => media.select("id"))
    .where((item) =>
      and(
        item.moderated.eq(false),
        item.createdAt.gte(since),
        communityVisibilityWhere("")(item),
        ...(cursor ? [item.id.gt(cursor)] : [])
      )
    )
    .orderBy((item) => item.id.asc())
    .limit(32)
    .all();
  const candidates = rows
    .map(({ postMedias, ...post }) => ({ ...post, attachments: postMedias }))
    .filter(promotionInput);
  if (candidates.length) {
    const known = await cacheRedis.mget(
      ...candidates.map(promotionDecisionKey)
    );
    const missing = candidates.filter((_, i) => {
      try {
        const record: unknown = JSON.parse(known[i] ?? "null");
        return (
          !record ||
          typeof record !== "object" ||
          !Reflect.get(record, "evidence")
        );
      } catch {
        return true;
      }
    });
    const evidence = await classifyPromotions(missing);
    await recordPromotionObservations(
      missing.flatMap((post) => {
        const value = evidence.get(post);
        return value
          ? [{ post, model: null, evidence: value, fillMissingOnly: true }]
          : [];
      })
    );
    // A partial batch is retryable. Next sweep reuses completed decisions,
    // and input filtering keeps unsupported rows from pinning the cursor.
    if (missing.some((post) => !evidence.has(post))) {
      return;
    }
  }
  await (rows.length === 32
    ? cacheRedis.set(cursorKey, rows[31].id, "EX", 86_400)
    : cacheRedis.del(cursorKey));
}
