import { prisma, rawQuery, visibleAccount } from "@asm/db";

import { worldLimit } from "./rate-limit";

// Story keys are SHA-256 hex, so an eddie cannot collide with a story.
export function eddieKey(id: string) {
  return `eddie:${id}`;
}
export async function eddieScores(ids: string[], viewer: string) {
  if (!ids.length) {
    return new Map<string, { aura: number; userVote: number }>();
  }
  const { rows } = await rawQuery<{
    key: string;
    aura: number;
    userVote: number;
  }>(
    'SELECT "storyKey" AS key, SUM(value)::int AS aura, COALESCE(MAX(value) FILTER(WHERE "userId"=$2),0)::int AS "userVote" FROM world_votes WHERE "storyKey"=ANY($1::text[]) GROUP BY "storyKey"',
    [ids.map(eddieKey), viewer],
    { key: "pg/text@1", aura: "pg/int4@1", userVote: "pg/int4@1" }
  );
  return new Map(
    rows.map(({ key, aura, userVote }) => [key, { aura, userVote }])
  );
}
export async function worldEddieVote(
  id: string,
  userId: string,
  value?: number
) {
  const limited = await worldLimit(
    value === undefined ? "world-feed" : "world-action",
    userId
  );
  if (limited) {
    return limited;
  }
  const comment = await prisma.orm.public.WorldEddie.where({ id })
    .where((row) => row.user.some(visibleAccount(userId)))
    .select("id")
    .first();
  if (!comment) {
    return new Response(null, { status: 404 });
  }
  const storyKey = eddieKey(id);
  const where = { storyKey, userId };
  if (value === 0) {
    await prisma.orm.public.WorldVote.where(where).deleteAndCount();
  } else if (value !== undefined) {
    await prisma.orm.public.WorldVote.upsert({
      conflictOn: ["userId", "storyKey"],
      create: { ...where, value },
      update: { value },
    });
  }
  const scores = await eddieScores([id], userId);
  return Response.json(scores.get(storyKey) ?? { aura: 0, userVote: 0 }, {
    headers: { "Cache-Control": "private, no-store" },
  });
}
