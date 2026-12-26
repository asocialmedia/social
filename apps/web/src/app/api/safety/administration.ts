import {
  and,
  prisma,
  publishSessionRevocation,
  userCache,
  fromPrismaDateTime,
  toPrismaDateTime,
} from "@asm/db";
import { z } from "zod";

import { rotatePlatformVisibility } from "@/lib/recommendations/platform-visibility";

const roles = ["safety_moderator", "safety_reviewer"];
const mutation = z.strictObject({
  manage: z.enum([
    "safety_moderator",
    "safety_reviewer",
    "user",
    "suspend",
    "reinstate",
  ]),
  id: z.string().min(1).max(256),
  version: z.number().int().nonnegative(),
  reason: z
    .string()
    .trim()
    .min(3)
    .max(500)
    .refine((value) => !value.includes("\0")),
});
function reply(data: object, status = 200) {
  return Response.json(data, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
}
function unavailable(status = 403) {
  return reply({ error: "Account action unavailable" }, status);
}
interface Actor {
  id: string;
  role: string;
}
export async function directory(user: Actor, params: URLSearchParams) {
  if (user.role !== "admin") {
    return unavailable();
  }
  const db = prisma.orm.public;
  const username = params.get("username")?.trim().replace(/^@/u, "");
  const subject = params.get("subject");
  const cursor = params.get("cursor");
  const banned = params.get("list") === "suspended";
  if ((username?.length ?? 0) > 128 || (cursor?.length ?? 0) > 256) {
    return unavailable(400);
  }
  const users = await db.Users.select(
    "id",
    "username",
    "displayName",
    "role",
    "banned",
    "safetyVersion",
    "avatarUrl"
  )
    .where((u) =>
      and(
        u.id.neq(user.id),
        u.accountDeletionAcceptedAt.isNull(),
        ...(subject ? [u.id.eq(subject)] : []),
        ...(username ? [u.username.eq(username)] : []),
        ...(!subject && !username
          ? [banned ? u.banned.eq(true) : u.role.in(roles)]
          : []),
        ...(cursor ? [u.id.gt(cursor)] : [])
      )
    )
    .orderBy((u) => u.id.asc())
    .limit(21)
    .all();
  const page = users.slice(0, 20);
  const history =
    (username || subject) && page.length === 1
      ? await db.SafetyAdminEvents.select(
          "action",
          "previous",
          "reason",
          "createdAt"
        )
          .where({ userId: page[0].id })
          .orderBy([(e) => e.createdAt.desc(), (e) => e.id.desc()])
          .limit(10)
          .all()
      : [];
  return reply({
    accounts: page,
    cursor: users.length > 20 ? page.at(-1)?.id : null,
    changes: history.map((e) => ({
      ...e,
      createdAt: fromPrismaDateTime(e.createdAt).toISOString(),
    })),
  });
}
export async function administer(user: Actor, body: unknown) {
  if (user.role !== "admin") {
    return unavailable();
  }
  const parsed = mutation.safeParse(body);
  if (!parsed.success) {
    return unavailable(400);
  }
  const { id, manage, reason, version } = parsed.data;
  if (id === user.id || id.startsWith("sys-")) {
    return unavailable();
  }
  const result = await prisma.transaction(async (tx) => {
    const db = tx.orm.public;
    const admin = await db.Users.select("id")
      .where({
        id: user.id,
        role: "admin",
        banned: false,
        accountDeletionAcceptedAt: null,
      })
      .forUpdate()
      .first();
    if (!admin) {
      return unavailable();
    }
    const target = await db.Users.select("role", "banned", "safetyVersion")
      .where({ id, accountDeletionAcceptedAt: null })
      .forUpdate()
      .first();
    if (!target || !["user", ...roles].includes(target.role)) {
      return unavailable();
    }
    if (target.safetyVersion !== version) {
      return unavailable(409);
    }
    const suspension = manage === "suspend" || manage === "reinstate";
    if (suspension) {
      if (target.banned !== (manage === "reinstate")) {
        return unavailable(409);
      }
    } else if (target.banned || target.role === manage) {
      return unavailable(409);
    }
    const banned = manage === "suspend";
    const role = suspension ? "user" : manage;
    await db.Users.where({ id }).updateFirst({
      safetyVersion: version + 1,
      role,
      ...(suspension
        ? { banned, banExpires: null, banReason: banned ? reason : null }
        : {}),
    });
    if (banned) {
      await db.Sessions.where({ userId: id }).deleteAndCount();
    }
    if (banned || role !== "safety_moderator") {
      const cases = await db.SafetyCases.select("id", "version")
        .where({ assignedTo: id, status: "reviewing" })
        .orderBy((c) => c.id.asc())
        .forUpdate()
        .all();
      if (cases.length) {
        const escalations = await db.SafetyEvents.select("caseId")
          .where((e) =>
            and(
              e.caseId.in(cases.map((item) => item.id)),
              e.action.eq("escalate")
            )
          )
          .all();
        const specialist = new Set(escalations.map((e) => e.caseId));
        const batches = new Map<
          string,
          { status: string; version: number; ids: string[] }
        >();
        for (const item of cases) {
          const status = specialist.has(item.id) ? "escalated" : "pending";
          const nextVersion = item.version + 1;
          const key = `${status}:${nextVersion}`;
          const batch = batches.get(key) ?? {
            status,
            version: nextVersion,
            ids: [],
          };
          batch.ids.push(item.id);
          batches.set(key, batch);
        }
        for (const batch of batches.values()) {
          // oxlint-disable-next-line no-await-in-loop -- Batch locked cases by their next version and destination.
          await db.SafetyCases.where((c) => c.id.in(batch.ids)).updateAndCount({
            assignedTo: null,
            status: batch.status,
            version: batch.version,
          });
        }
        const createdAt = toPrismaDateTime(new Date());
        await db.SafetyEvents.createAll(
          cases.map((item) => ({
            caseId: item.id,
            action: "release",
            version: item.version + 1,
            actorId: user.id,
            reason: "Staff access changed",
            createdAt,
          }))
        );
      }
    }
    await db.SafetyAdminEvents.create({
      userId: id,
      actorId: user.id,
      action: manage,
      previous: target.banned ? "suspended" : target.role,
      reason,
      createdAt: toPrismaDateTime(new Date()),
    });
    return reply({ ok: true });
  });
  if (result.ok) {
    await Promise.allSettled([
      userCache.invalidateUserDetail(id),
      ...(["suspend", "reinstate"].includes(manage)
        ? [rotatePlatformVisibility()]
        : []),
      ...(manage === "suspend" ? [publishSessionRevocation(id, {})] : []),
    ]);
  }
  return result;
}
