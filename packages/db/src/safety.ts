import type { RestrictionAction } from "@asm/messages";
import { restrictionLifetime, SAFETY_EVIDENCE_LIFETIME } from "@asm/messages";
import { and } from "@prisma/orm-postgres/orm-client";

import { toPrismaDateTime } from "./dates";
import type { PrismaOrm } from "./prisma";
import prisma from "./prisma";

export async function hasSafetyRestriction(
  userId: string,
  actions: readonly RestrictionAction[],
  now = new Date(),
  orm: PrismaOrm = prisma.orm
) {
  const after = toPrismaDateTime(new Date(now.getTime() - restrictionLifetime));
  const active = await orm.public.SafetyCases.select("id")
    .where((row) =>
      and(
        row.subjectId.eq(userId),
        row.decidedAt.gt(after),
        row.status.in(["restricted", "appealed", "withdrawn", "upheld"]),
        row.events.some((event) => event.action.in([...actions]))
      )
    )
    .first();
  return Boolean(active);
}
export function expireSafetyEvidence(now = new Date()) {
  const cutoff = toPrismaDateTime(
    new Date(now.getTime() - SAFETY_EVIDENCE_LIFETIME)
  );
  return prisma.transaction(async (tx) => {
    const events = tx.orm.public.SafetyEvents;
    const due = await events
      .select("id")
      .where((row) =>
        and(
          row.action.eq("submitted"),
          row.reason.neq(""),
          row.createdAt.lte(cutoff)
        )
      )
      .orderBy((row) => row.createdAt.asc())
      .limit(500)
      .forUpdate()
      .all();
    if (!due.length) {
      return 0;
    }
    return events
      .where((row) => row.id.in(due.map((event) => event.id)))
      .updateAndCount({ reason: "" });
  });
}
