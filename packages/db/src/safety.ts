import {
  restrictionActions,
  restrictionLifetime,
  SAFETY_EVIDENCE_LIFETIME,
} from "@asm/messages";
import type { RestrictionAction } from "@asm/messages";
import { and } from "@prisma/orm-postgres/orm-client";

import { fromPrismaDateTime, toPrismaDateTime } from "./dates";
import type { PrismaOrm } from "./prisma";
import prisma from "./prisma";
import { SYSTEM_MODERATION_USER_ID } from "./users/reserved-usernames";

export async function readSafetyBacklog() {
  const pending = prisma.orm.public.SafetyCases.where((row) =>
    row.status.in(["pending", "reviewing", "escalated", "appealed"])
  );
  const [oldest, total] = await Promise.all([
    pending
      .select("createdAt")
      .orderBy((row) => row.createdAt.asc())
      .first(),
    pending.aggregate((a) => ({ count: a.count() })),
  ]);
  return {
    depth: Number(total.count),
    oldestSeconds: oldest
      ? Math.max(
          0,
          Date.now() - fromPrismaDateTime(oldest.createdAt).getTime()
        ) / 1000
      : 0,
  };
}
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

// Access checks use the decision timestamp so a delayed maintenance job cannot extend a restriction.
export function recordExpiredRestrictions(now = new Date()) {
  const cutoff = toPrismaDateTime(
    new Date(now.getTime() - restrictionLifetime)
  );
  return prisma.transaction(async (tx) => {
    const db = tx.orm.public;
    const due = await db.SafetyCases.select("id", "version", "subjectId")
      .where((row) =>
        and(
          row.subjectId.isNotNull(),
          row.decidedAt.lte(cutoff),
          row.status.in(["restricted", "appealed", "withdrawn", "upheld"]),
          row.events.some((event) => event.action.in([...restrictionActions])),
          row.events.none((event) => event.action.eq("expired"))
        )
      )
      .orderBy((row) => row.id.asc())
      .limit(50)
      .forUpdate()
      .all();
    const notices: { id: string; recipientId: string }[] = [];
    for (const row of due) {
      if (!row.subjectId) {
        continue;
      }
      // oxlint-disable-next-line no-await-in-loop -- The bounded batch updates locked cases in stable order.
      const count = await db.SafetyCases.where({
        id: row.id,
        version: row.version,
      }).updateAndCount({ version: row.version + 1 });
      if (!count) {
        continue;
      }
      // oxlint-disable-next-line no-await-in-loop -- Record only successful version transitions.
      await db.SafetyEvents.create({
        createdAt: toPrismaDateTime(now),
        caseId: row.id,
        action: "expired",
        version: row.version + 1,
        reason: "",
      });
      // oxlint-disable-next-line no-await-in-loop -- Commit the notification with the event before enqueueing.
      const notice = await db.Notifications.select("id", "recipientId").create({
        _type: "MODERATION",
        safetyCaseId: row.id,
        issuerId: SYSTEM_MODERATION_USER_ID,
        recipientId: row.subjectId,
      });
      notices.push(notice);
    }
    return notices;
  });
}
