import { SAFETY_EVIDENCE_LIFETIME } from "@asm/messages";
import { and } from "@prisma/orm-postgres/orm-client";

import { toPrismaDateTime } from "./dates";
import prisma from "./prisma";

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
