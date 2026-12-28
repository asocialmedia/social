import type { PrismaTransaction } from "@asm/db";
import {
  and,
  or,
  prisma,
  rawQuery,
  messageReportAllowed,
  activeCommunityReviewer,
  visibleAccount,
  communityContentVisibilityWhere,
  communityVisibilityWhere,
  getCommunityChatMessageRoomAccess,
  fromPrismaDateTime,
  toPrismaDateTime,
} from "@asm/db";
import {
  restrictionLifetime,
  restrictionActions,
  isRestriction,
  queueFilters,
  queueTargets,
  queueAges,
  reasons,
  caseActions,
  validReason,
} from "@asm/messages";
import {
  mastodonAuthorId,
  mastodonPostId,
  externalUriSchema,
} from "@asm/protocols/discovery";
import { revalidateTag } from "next/cache";
import { z } from "zod";

import { getSessionFromApi } from "@/lib/auth/session";
import { parseBoundedJsonBody } from "@/lib/messages/bounded-json";
import {
  canSealEvidence,
  sealEvidence,
  readEvidence,
} from "@/lib/moderation/evidence";
import {
  countReport,
  countFailure,
  recordReviewTime,
} from "@/lib/moderation/metrics";
import { lockPostModeration } from "@/lib/moderation/post-enforcement";
import { areBlocked } from "@/lib/moderation/relationships";
import { getModerationSystemUserId } from "@/lib/moderation/system-moderation-user";
import {
  newNotificationEvents,
  resetNotificationEvents,
  flushNotificationEvents,
} from "@/lib/notifications/deferred-events";
import {
  consumeProtocolBudget,
  ProtocolBudgetError,
} from "@/lib/protocols/budget";

import { administer, directory } from "./administration";
import lockReporter from "./lockReporter.sql" with { type: "text" };

const db = prisma.orm.public;
const id = z
  .string()
  .min(1)
  .max(512)
  .regex(/^\S+$/u)
  .refine((value) => !value.includes("\0"));
const reason = z
  .string()
  .trim()
  .max(1000)
  .refine((value) => !value.includes("\0"));
const report = z.strictObject({
  kind: z.enum([
    "account",
    "post",
    "communityPost",
    "reply",
    "externalReply",
    "worldReply",
    "community",
    "message",
    "chat",
    "external",
    "did",
  ]),
  id,
  category: z.string(),
  detail: z.string(),
  explanation: reason,
  evidence: z
    .strictObject({
      consent: z.literal(true),
      context: z
        .array(z.strictObject({ id, text: z.string().min(1).max(1000) }))
        .min(1)
        .max(2)
        .optional(),
      text: z.string().min(1).max(2000),
    })
    .optional(),
});
const change = z.strictObject({
  id,
  version: z.number().int().nonnegative(),
  action: z.enum([
    "assign",
    "note",
    "hideLocal",
    "restoreLocal",
    "reopen",
    "claim",
    "release",
    "escalate",
    "escalateAppeal",
    "dismiss",
    ...restrictionActions,
    "warn",
    "sensitive",
    "lockReplies",
    "remove",
    "appeal",
    "withdraw",
    "requestContext",
    "provideContext",
    "accept",
    "reject",
  ]),
  reason,
});
function respond(data: unknown, status = 200) {
  return Response.json(data, {
    headers: { "Cache-Control": "private, no-store" },
    status,
  });
}
function fail(status = 404) {
  const messages: Record<number, string> = {
    429: "Too many reports. Try again later.",
    409: "Case changed. Refresh to continue.",
    401: "Sign in again.",
  };
  return respond(
    { error: messages[status] ?? "This action is unavailable." },
    status
  );
}
function publicStatus(status: string) {
  return ["pending", "reviewing", "escalated"].includes(status)
    ? "Under review"
    : "Reviewed";
}
async function actor() {
  const session = await getSessionFromApi();
  if (!session) {
    return null;
  }
  return db.Users.select("id", "role")
    .where((u) =>
      and(
        u.id.eq(session.user.id),
        u.accountDeletionAcceptedAt.isNull(),
        u.banned.eq(false)
      )
    )
    .first();
}
async function resolveTarget(
  { kind, id: key, evidence }: z.infer<typeof report>,
  viewer: string
) {
  let communityId: string | null = null;
  let subject: string | undefined;
  let snapshot: string | undefined;
  let target = `${kind}:${key}`;
  switch (kind) {
    case "account": {
      const account = await db.Users.select("id")
        .where((u) => and(u.id.eq(key), u.accountDeletionAcceptedAt.isNull()))
        .first();
      subject = account?.id;
      break;
    }
    case "post":
    case "communityPost": {
      const post = await db.Posts.select(
        "userId",
        "communityId",
        "isGust",
        "content"
      )
        .where((p) =>
          and(
            p.id.eq(key),
            p.moderated.eq(false),
            communityVisibilityWhere(viewer)(p)
          )
        )
        .first();
      if (!post || Boolean(post.communityId) !== (kind === "communityPost")) {
        return null;
      }
      ({ communityId } = post);
      target = `${post.isGust ? "gust" : kind}:${key}`;
      snapshot = post.content?.slice(0, 2000);
      subject = post.userId;
      break;
    }
    case "worldReply": {
      if (!z.uuid().safeParse(key).success) {
        return null;
      }
      const reply = await db.WorldEddie.select("userId", "content")
        .where({ id: key })
        .where((row) => row.user.some(visibleAccount(viewer)))
        .first();
      if (!reply) {
        return null;
      }
      subject = reply.userId;
      snapshot = reply.content.slice(0, 2000);
      break;
    }
    case "externalReply": {
      const comment = await db.ExternalComments.select("userId", "content")
        .where({ id: key, deleted: false })
        .first();
      if (comment) {
        subject = comment.userId ?? undefined;
        snapshot = comment.content.slice(0, 2000);
        break;
      }
      // Fleet responses are ordinary posts displayed alongside local comments.
      const response = await db.Posts.select("userId", "content", "isGust")
        .where((p) =>
          and(
            p.id.eq(key),
            p.externalParentId.isNotNull(),
            p.moderated.eq(false),
            p.communityId.isNull(),
            communityVisibilityWhere(viewer)(p)
          )
        )
        .first();
      if (!response) {
        return null;
      }
      target = `${response.isGust ? "gust" : "post"}:${key}`;
      subject = response.userId;
      snapshot = response.content.slice(0, 2000);
      break;
    }
    case "reply": {
      const comment = await db.Comments.select("userId", "content", "postId")
        .where((c) =>
          and(
            c.id.eq(key),
            c.deleted.eq(false),
            c.post.some((post) =>
              and(
                post.moderated.eq(false),
                communityVisibilityWhere(viewer)(post)
              )
            )
          )
        )
        .first();
      if (comment) {
        const parent = await db.Posts.select("communityId")
          .where({ id: comment.postId })
          .first();
        communityId = parent?.communityId ?? null;
      }
      snapshot = comment?.content.slice(0, 2000);
      subject = comment?.userId ?? undefined;
      break;
    }
    case "community": {
      const community = await db.Communities.select("ownerId")
        .where({ id: key })
        .where(communityContentVisibilityWhere(viewer))
        .first();
      subject = community?.ownerId;
      break;
    }
    case "chat": {
      const access = await getCommunityChatMessageRoomAccess(key, viewer).catch(
        () => null
      );
      if (!access) {
        return null;
      }
      const message = await db.CommunityChatMessages.select(
        "senderId",
        "payload"
      )
        .where((m) =>
          and(m.id.eq(key), m.roomId.eq(access.room.id), m.deletedAt.isNull())
        )
        .first();
      if (access.room.visibility === "PUBLIC") {
        ({ communityId } = access);
        const payload = message?.payload;
        if (
          payload &&
          typeof payload === "object" &&
          "content" in payload &&
          typeof payload.content === "string"
        ) {
          snapshot = payload.content.slice(0, 2000);
        }
      }
      subject = message?.senderId;
      break;
    }
    case "message": {
      const message = await db.Messages.select(
        "senderId",
        "conversationId",
        "creationSequence",
        "expiresAt"
      )
        .where({ id: key })
        .first();
      if (
        !message ||
        !(await messageReportAllowed({
          messageId: key,
          userId: viewer,
          conversationId: message.conversationId,
        }))
      ) {
        return null;
      }
      if (evidence?.context) {
        const ids = new Set(evidence.context.map((row) => row.id));
        if (
          ids.size !== evidence.context.length ||
          ids.has(key) ||
          message.expiresAt
        ) {
          return null;
        }
        const context = await db.Messages.select("id", "creationSequence")
          .where((row) =>
            and(
              row.conversationId.eq(message.conversationId),
              row.senderId.eq(message.senderId),
              row.id.in([...ids]),
              row.expiresAt.isNull(),
              row.deletedAt.isNull()
            )
          )
          .all();
        if (
          context.length !== ids.size ||
          context.some(
            (row) =>
              Math.abs(row.creationSequence - message.creationSequence) !== 1
          )
        ) {
          return null;
        }
        const access = await Promise.all(
          context.map((row) =>
            messageReportAllowed({
              messageId: row.id,
              userId: viewer,
              conversationId: message.conversationId,
            })
          )
        );
        if (!access.every(Boolean)) {
          return null;
        }
        snapshot = JSON.stringify({
          selected: evidence.text,
          context: evidence.context.map((entry) => ({
            messageId: entry.id,
            text: entry.text,
          })),
        });
      }
      subject = message.senderId;
      break;
    }
    case "did": {
      if (mastodonAuthorId.safeParse(key).success) {
        await consumeProtocolBudget(viewer, "feedback", true);
        const { readMastodonResource } =
          await import("@/lib/protocols/mastodon-service");
        const profile = await readMastodonResource(
          { kind: "profile", actor: key },
          AbortSignal.timeout(8000)
        );
        return profile.author?.id === key
          ? { target: key, subjectId: null }
          : null;
      }
      if (!/^did:(?:plc|web):[A-Za-z0-9._:%-]{1,248}$/u.test(key)) {
        return null;
      }
      const author = await db.ExternalAuthors.select("did", "status")
        .where({ did: key })
        .first();
      if (author) {
        return author.status === "active"
          ? { target: key, subjectId: null }
          : null;
      }
      await consumeProtocolBudget(viewer, "feedback", true);
      const { readBlueskyProfileResource } =
        await import("@/lib/protocols/service");
      const profile = await readBlueskyProfileResource(
        "profile",
        new URLSearchParams({ actor: key }),
        AbortSignal.timeout(8000),
        crypto.randomUUID()
      );
      return "id" in profile && profile.id === key
        ? { target: key, subjectId: null }
        : null;
    }
    case "external": {
      if (mastodonPostId.safeParse(key).success) {
        await consumeProtocolBudget(viewer, "feedback", true);
        const { readMastodonResource } =
          await import("@/lib/protocols/mastodon-service");
        const status = await readMastodonResource(
          { kind: "status", uri: key },
          AbortSignal.timeout(8000)
        );
        return status.post?.id === key
          ? { target: key, subjectId: null }
          : null;
      }
      if (!externalUriSchema.safeParse(key).success) {
        return null;
      }
      const authorId = key.split("/").at(2);
      const post = await db.ExternalPosts.select("authorId", "available")
        .where({ uri: key, source: "bluesky" })
        .first();
      if (post) {
        return post.available && post.authorId === authorId
          ? { target: key, subjectId: null }
          : null;
      }
      await consumeProtocolBudget(viewer, "feedback", true);
      const { readBlueskyPosts } = await import("@/lib/protocols/service");
      const [current] = await readBlueskyPosts(
        [key],
        AbortSignal.timeout(8000),
        crypto.randomUUID()
      );
      return current?.id === key && current.author.id === authorId
        ? { target: key, subjectId: null }
        : null;
    }
    default: {
      return null;
    }
  }
  if (
    !subject ||
    subject === viewer ||
    (kind !== "message" && (await areBlocked(viewer, subject)))
  ) {
    return null;
  }
  return { subjectId: subject, target, snapshot, communityId };
}

async function withSafetyUpdates(
  work: (
    tx: PrismaTransaction,
    notify: (recipientId: string | null, safetyCaseId: string) => Promise<void>
  ) => Promise<Response>
) {
  const events = newNotificationEvents();
  const issuerId = await getModerationSystemUserId();
  const response = await prisma.transaction((tx) => {
    resetNotificationEvents(events);
    return work(tx, async (recipientId, safetyCaseId) => {
      if (!recipientId) {
        return;
      }
      const notification = await tx.orm.public.Notifications.select(
        "id"
      ).create({ _type: "MODERATION", issuerId, recipientId, safetyCaseId });
      events.created.push({ notificationId: notification.id, recipientId });
    });
  });
  flushNotificationEvents(events, "safety");
  return response;
}
const urgentCategories = [
  "Child safety",
  "Threats and violence",
  "Self-harm and suicide",
];
async function alertReviewer(
  tx: PrismaTransaction,
  notify: (id: string | null) => Promise<void>,
  conflicts: (string | null)[],
  appeal = false
) {
  const eligible = await tx.orm.public.Users.select("id")
    .where((u) =>
      and(
        u.role.in(appeal ? ["safety_reviewer", "admin"] : ["admin"]),
        u.accountDeletionAcceptedAt.isNull(),
        u.banned.eq(false),
        ...conflicts.flatMap((excluded) =>
          excluded ? [u.id.neq(excluded)] : []
        )
      )
    )
    .orderBy((u) => u.id.asc())
    .first();
  if (eligible) {
    await notify(eligible.id);
  }
}
async function submit(input: z.infer<typeof report>, reporterId: string) {
  if (!validReason(input.kind, input.category, input.detail)) {
    return fail(400);
  }
  if (input.evidence && input.kind !== "message") {
    return fail(400);
  }
  if (input.evidence && !canSealEvidence()) {
    return respond({ error: "Evidence storage unavailable" }, 503);
  }
  let resolved;
  try {
    resolved = await resolveTarget(input, reporterId);
  } catch (error) {
    if (error instanceof ProtocolBudgetError) {
      return fail(429);
    }
    if (input.kind === "did" || input.kind === "external") {
      return fail(502);
    }
    throw error;
  }
  if (!resolved) {
    return fail();
  }
  const selectedText =
    ("snapshot" in resolved && canSealEvidence()
      ? resolved.snapshot
      : undefined) ?? input.evidence?.text;
  return withSafetyUpdates(async (tx, notify) => {
    await rawQuery<{ ok: string }>(
      lockReporter,
      [reporterId],
      { ok: "pg/text@1" },
      tx
    );
    const tables = tx.orm.public;
    const identity = {
      reporterId,
      target: resolved.target,
      category: input.category,
    };
    const prior = await tables.SafetyCases.select("id").where(identity).first();
    if (prior) {
      return respond(prior);
    }
    const recent = await tables.SafetyCases.select("id")
      .where((row) =>
        and(
          row.reporterId.eq(reporterId),
          row.createdAt.gt(toPrismaDateTime(new Date(Date.now() - 3_600_000)))
        )
      )
      .limit(20)
      .all();
    if (recent.length >= 20) {
      return fail(429);
    }
    const created = await tables.SafetyCases.select("id").create({
      createdAt: toPrismaDateTime(new Date()),
      ...identity,
      subjectId: resolved.subjectId,
      communityId: "communityId" in resolved ? resolved.communityId : null,
      detail: input.detail,
      explanation: input.explanation,
    });
    await tables.SafetyEvents.create({
      createdAt: toPrismaDateTime(new Date()),
      caseId: created.id,
      action: "submitted",
      actorId: reporterId,
      version: 0,
      reason: selectedText ? sealEvidence(created.id, selectedText) : "",
    });
    await notify(reporterId, created.id);
    if (
      (/^(?:post|gust):/u.test(resolved.target) &&
        !("communityId" in resolved && resolved.communityId)) ||
      urgentCategories.includes(input.category) ||
      input.detail === "Non-consensual intimate content"
    ) {
      await alertReviewer(tx, (recipient) => notify(recipient, created.id), [
        reporterId,
        resolved.subjectId,
      ]);
    }
    return respond(created, 201);
  });
}

function staff(role: string) {
  return (
    role === "admin" ||
    role === "safety_moderator" ||
    role === "safety_reviewer"
  );
}
const statuses = {
  assign: "reviewing",
  note: "reviewing",
  hideLocal: "hidden",
  restoreLocal: "restored",
  reopen: "pending",
  claim: "reviewing",
  release: "pending",
  escalate: "escalated",
  escalateAppeal: "appealed",
  dismiss: "dismissed",
  warn: "warned",
  sensitive: "labeled",
  lockReplies: "locked",
  remove: "removed",
  appeal: "appealed",
  withdraw: "withdrawn",
  requestContext: "appealed",
  provideContext: "appealed",
  accept: "reversed",
  reject: "upheld",
};
function transition(
  input: z.infer<typeof change>,
  user: { role: string; id: string }
) {
  const { id: key, version, action, reason: note } = input;
  const personal =
    action === "appeal" || action === "withdraw" || action === "provideContext";
  const local = !personal && !staff(user.role);
  if (
    !note &&
    action !== "claim" &&
    action !== "release" &&
    action !== "withdraw"
  ) {
    return fail(400);
  }
  return withSafetyUpdates(async (tx, notify) => {
    const tables = tx.orm.public;
    if (!personal) {
      const current = await tables.Users.select("id")
        .where({
          id: user.id,
          role: user.role,
          banned: false,
          accountDeletionAcceptedAt: null,
        })
        .forUpdate()
        .first();
      if (!current) {
        return fail(403);
      }
    }
    const row = await tables.SafetyCases.where({ id: key }).first();
    if (local) {
      if (
        !row?.communityId ||
        !["pending", "reviewing"].includes(row.status) ||
        ![
          "claim",
          "release",
          "dismiss",
          "escalate",
          "remove",
          "lockReplies",
        ].includes(action)
      ) {
        return fail(403);
      }
      const membership = await tables.CommunityMembers.select("id")
        .where(activeCommunityReviewer(user.id, row.communityId))
        .forUpdate()
        .first();
      if (!membership) {
        return fail(403);
      }
    }
    if (
      !row ||
      row.reporterId === user.id ||
      personal !== (row.subjectId === user.id)
    ) {
      return fail();
    }
    if (
      (action === "hideLocal" || action === "restoreLocal") &&
      user.role !== "admin"
    ) {
      return fail(403);
    }
    if (row.version !== version) {
      return fail(409);
    }
    const specialist =
      row.target.startsWith("message:") ||
      row.category === "Child safety" ||
      row.detail === "Non-consensual intimate content" ||
      row.status === "escalated" ||
      Boolean(
        await tables.SafetyEvents.select("id")
          .where((e) =>
            and(e.caseId.eq(key), e.action.in(["escalate", "escalateAppeal"]))
          )
          .first()
      );
    if (!personal && specialist && user.role !== "admin") {
      return fail(403);
    }
    const context =
      row.status === "appealed"
        ? await tables.SafetyEvents.select("action", "actorId")
            .where((e) =>
              and(
                e.caseId.eq(key),
                e.action.in(["requestContext", "provideContext"])
              )
            )
            .all()
        : [];
    const question = context.find((e) => e.action === "requestContext");
    if (
      !caseActions(
        {
          target: row.target,
          status: row.status,
          canEscalateAppeal: user.role === "safety_reviewer",
          question: question?.action,
          response: context.find((e) => e.action === "provideContext")?.action,
        },
        personal ? "account" : "queue"
      ).includes(action)
    ) {
      return fail(409);
    }
    if (
      user.role === "safety_reviewer" &&
      !personal &&
      row.status !== "appealed"
    ) {
      return fail(403);
    }
    if (
      user.role === "safety_moderator" &&
      !personal &&
      (row.status === "appealed" || isRestriction(action))
    ) {
      return fail(403);
    }
    if (
      row.status === "reviewing" &&
      row.assignedTo !== user.id &&
      !(action === "assign" && user.role === "admin")
    ) {
      return fail(403);
    }
    if (row.status === "appealed" && row.decidedBy === user.id) {
      return fail(403);
    }
    if ((isRestriction(action) || action === "warn") && !row.subjectId) {
      return fail(400);
    }
    if (
      action === "appeal" &&
      (!row.decidedAt ||
        Date.now() - fromPrismaDateTime(row.decidedAt).getTime() >
          30 * 86_400_000)
    ) {
      return fail(409);
    }
    let assignee: string | null = null;
    if (action === "claim" || action === "note") {
      assignee = user.id;
    }
    if (action === "assign") {
      const candidate = await tables.Users.select("id", "role")
        .where((u) =>
          and(
            u.username.eq(note.replace(/^@/u, "")),
            u.banned.eq(false),
            u.accountDeletionAcceptedAt.isNull(),
            u.role.in(["admin", "safety_moderator"])
          )
        )
        .first();
      if (
        !candidate ||
        candidate.id === row.reporterId ||
        candidate.id === row.subjectId ||
        candidate.id === row.assignedTo
      ) {
        return fail(400);
      }
      if (candidate.role === "safety_moderator" && specialist) {
        return fail(403);
      }
      assignee = candidate.id;
    }
    const removing = action === "remove";
    const labeling = action === "sensitive";
    const reversal =
      action === "accept"
        ? await tables.SafetyEvents.select("action")
            .where((event) =>
              and(
                event.caseId.eq(key),
                event.action.in(["remove", "sensitive"])
              )
            )
            .first()
        : null;
    const restoring = reversal?.action === "remove";
    const unlabeling = reversal?.action === "sensitive";
    const postId = row.target.slice(row.target.indexOf(":") + 1);
    if (
      removing ||
      restoring ||
      labeling ||
      unlabeling ||
      action === "lockReplies"
    ) {
      if (!row.subjectId) {
        return fail();
      }
      await lockPostModeration(tx, postId);
      const post = await tables.Posts.select(
        "userId",
        "moderated",
        "communityId",
        "explicitContent"
      )
        .where({ id: postId })
        .first();
      if (
        (removing || labeling || action === "lockReplies") &&
        (!post ||
          post.moderated ||
          (labeling && post.explicitContent) ||
          post.userId !== row.subjectId ||
          (local && post.communityId !== row.communityId))
      ) {
        return fail(409);
      }
    }
    let status = isRestriction(action) ? "restricted" : statuses[action];
    if (specialist && (action === "release" || action === "reopen")) {
      status = "escalated";
    }
    const count = await tables.SafetyCases.where({
      id: key,
      version,
    }).updateAndCount({
      status,
      version: version + 1,
      assignedTo: assignee,
      ...(isRestriction(action) ||
      action === "warn" ||
      labeling ||
      action === "hideLocal" ||
      action === "lockReplies" ||
      removing
        ? {
            decision: note,
            decidedAt: toPrismaDateTime(new Date()),
            decidedBy: user.id,
          }
        : {}),
    });
    if (!count) {
      return fail(409);
    }
    if ((labeling || unlabeling) && row.subjectId) {
      await tables.Posts.where({
        id: postId,
        userId: row.subjectId,
      }).updateAndCount({ explicitContent: labeling });
    }
    if ((removing || restoring) && row.subjectId) {
      await tables.Posts.where({
        id: postId,
        userId: row.subjectId,
      }).updateAndCount({ moderated: removing });
    }
    await tables.SafetyEvents.create({
      createdAt: toPrismaDateTime(new Date()),
      caseId: key,
      version: version + 1,
      actorId: user.id,
      reason: action === "assign" ? (assignee ?? "") : note,
      action,
    });
    if (
      isRestriction(action) ||
      removing ||
      labeling ||
      action === "hideLocal" ||
      action === "lockReplies" ||
      action === "dismiss" ||
      action === "warn"
    ) {
      await notify(row.reporterId, key);
    }
    if (
      isRestriction(action) ||
      [
        "remove",
        "sensitive",
        "lockReplies",
        "warn",
        "accept",
        "reject",
        "appeal",
        "withdraw",
        "requestContext",
      ].includes(action)
    ) {
      await notify(row.subjectId, key);
    }
    if (
      row.status === "appealed" &&
      (action === "accept" || action === "reject")
    ) {
      const appeal = await tables.SafetyEvents.select("createdAt")
        .where({ caseId: key, action: "appeal" })
        .first();
      if (appeal) {
        recordReviewTime("appeal", fromPrismaDateTime(appeal.createdAt));
      }
    }
    if (
      isRestriction(action) ||
      [
        "dismiss",
        "warn",
        "remove",
        "lockReplies",
        "hideLocal",
        "sensitive",
      ].includes(action)
    ) {
      recordReviewTime("review", fromPrismaDateTime(row.createdAt));
    }
    if (
      action === "appeal" ||
      action === "escalate" ||
      action === "escalateAppeal"
    ) {
      await alertReviewer(
        tx,
        (recipient) => notify(recipient, key),
        [row.reporterId, row.subjectId, row.decidedBy, user.id],
        action === "appeal" && !specialist
      );
    }
    if (action === "provideContext" && question?.actorId) {
      await notify(question.actorId, key);
    }
    if (action === "claim" || action === "assign") {
      await notify(assignee, key);
    }
    return respond({ status });
  });
}
export async function POST(request: Request) {
  const user = await actor();
  if (!user) {
    return fail(401);
  }
  if (!request.headers.get("content-type")?.includes("application/json")) {
    return fail(415);
  }
  const body = await parseBoundedJsonBody(request, 32_000).catch(() => null);
  if (body && typeof body === "object" && "manage" in body) {
    return administer(user, body);
  }
  const access = z.strictObject({ readEvidence: id }).safeParse(body);
  if (access.success) {
    if (user.role === "safety_reviewer") {
      return fail(403);
    }
    const caseId = access.data.readEvidence;
    return prisma.transaction(async (tx) => {
      const row = await tx.orm.public.SafetyCases.where({
        id: caseId,
        assignedTo: user.id,
        status: "reviewing",
      }).first();
      if (!staff(user.role)) {
        if (
          !row?.communityId ||
          !/^(?:communityPost|gust|reply|chat):/u.test(row.target)
        ) {
          return fail(403);
        }
        const member = await tx.orm.public.CommunityMembers.select("id")
          .where(activeCommunityReviewer(user.id, row.communityId))
          .forUpdate()
          .first();
        if (!member) {
          return fail(403);
        }
      }
      if (
        !row ||
        row.reporterId === user.id ||
        row.subjectId === user.id ||
        !/^(?:message|post|communityPost|gust|reply|externalReply|worldReply|chat):/u.test(
          row.target
        ) ||
        (user.role !== "admin" &&
          (row.target.startsWith("message:") ||
            row.category === "Child safety" ||
            row.detail === "Non-consensual intimate content"))
      ) {
        return fail();
      }
      const event = await tx.orm.public.SafetyEvents.where({
        caseId,
        version: 0,
      }).first();
      const evidence = event
        ? readEvidence(
            caseId,
            event.reason,
            fromPrismaDateTime(event.createdAt)
          )
        : null;
      if (!evidence) {
        return respond({});
      }
      const count = await tx.orm.public.SafetyCases.where({
        id: caseId,
        version: row.version,
      }).updateAndCount({ version: row.version + 1 });
      if (!count) {
        return fail(409);
      }
      await tx.orm.public.SafetyEvents.create({
        createdAt: toPrismaDateTime(new Date()),
        caseId,
        actorId: user.id,
        version: row.version + 1,
        action: "evidence_access",
        reason: "",
      });
      return respond({ evidence, version: row.version + 1 });
    });
  }
  const submission = report.safeParse(body);
  if (submission.success) {
    const submitted = await submit(submission.data, user.id);
    countReport(submitted.status);
    return submitted;
  }
  const edit = change.safeParse(body);
  if (!edit.success) {
    return fail(400);
  }
  const response = await Promise.resolve(transition(edit.data, user)).catch(
    (error) => {
      countFailure();
      throw error;
    }
  );
  if (
    response.ok &&
    ["remove", "sensitive", "accept"].includes(edit.data.action) &&
    process.env.NODE_ENV !== "test"
  ) {
    revalidateTag("og-post-card", { expire: 0 });
    revalidateTag("media-object", { expire: 0 });
  }
  return response;
}
export async function GET(request: Request) {
  const user = await actor();
  if (!user) {
    return fail(401);
  }
  const params = new URL(request.url).searchParams;
  const view = params.get("view");
  if (view === "management") {
    return directory(user, params);
  }
  const queue = view === "queue";
  const local = !staff(user.role);
  const membership = local
    ? await db.CommunityMembers.select("id")
        .where(activeCommunityReviewer(user.id))
        .first()
    : null;
  if (queue && local && !membership) {
    return fail(403);
  }
  const filter = z
    .enum(queueFilters)
    .safeParse(params.get("filter") ?? "All reports");
  if (!filter.success) {
    return fail(400);
  }
  const bucket = queue ? filter.data : "All reports";
  const category = queue ? params.get("category") : null;
  const kind = queue ? params.get("kind") : null;
  const age = queue ? params.get("age") : null;
  const oldest = queue && params.get("sort") === "Oldest";
  if (
    (category && !Object.hasOwn(reasons, category)) ||
    (kind && !queueTargets.some((t) => t === kind)) ||
    (age && !queueAges.some((a) => a === age))
  ) {
    return fail(400);
  }
  const dayAgo = toPrismaDateTime(new Date(Date.now() - 86_400_000));
  const weekAgo = toPrismaDateTime(new Date(Date.now() - 7 * 86_400_000));
  const status = queue ? params.get("status") : null;
  const cursor = params.get("cursor");
  const boundary = cursor
    ? await db.SafetyCases.select("createdAt", "id")
        .where({ id: cursor })
        .first()
    : null;
  if (cursor && !boundary) {
    return fail(400);
  }
  const requestedCase = params.get("caseId");
  const rows = await db.SafetyCases.where((row) =>
    and(
      ...(requestedCase ? [row.id.eq(requestedCase)] : []),
      ...(queue
        ? [
            and(
              or(row.subjectId.isNull(), row.subjectId.neq(user.id)),
              or(row.reporterId.isNull(), row.reporterId.neq(user.id)),
              or(row.status.neq("appealed"), row.decidedBy.neq(user.id))
            ),
          ]
        : []),
      ...(!queue && view === "account"
        ? [and(row.subjectId.eq(user.id), row.decision.isNotNull())]
        : []),
      ...(!queue && view !== "account" ? [row.reporterId.eq(user.id)] : []),
      ...(queue && local
        ? [
            row.community.some((c) =>
              c.communityMembers.some(activeCommunityReviewer(user.id))
            ),
            row.status.in(["pending", "reviewing"]),
            or(row.assignedTo.isNull(), row.assignedTo.eq(user.id)),
          ]
        : []),
      ...(queue && user.role !== "admin"
        ? [
            user.role === "safety_reviewer"
              ? row.status.eq("appealed")
              : row.status.neq("appealed"),
            row.events.none((event) =>
              event.action.in(["escalate", "escalateAppeal"])
            ),
            row.status.neq("escalated"),
            row.category.neq("Child safety"),
            row.detail.neq("Non-consensual intimate content"),
            or(
              row.target.like("account:%"),
              row.target.like("post:%"),
              row.target.like("gust:%"),
              row.target.like("reply:%"),
              row.target.like("externalReply:%"),
              row.target.like("worldReply:%"),
              row.target.like("community:%"),
              row.target.like("communityPost:%"),
              row.target.like("chat:%"),
              row.target.like("https://%"),
              row.target.like("at://%"),
              row.target.like("did:%")
            ),
          ]
        : []),
      ...(bucket === "Unassigned"
        ? [row.assignedTo.isNull(), row.status.in(["pending", "escalated"])]
        : []),
      ...(bucket === "Assigned to me" ? [row.assignedTo.eq(user.id)] : []),
      ...(bucket === "Pending review" ? [row.status.eq("pending")] : []),
      ...(bucket === "Under review" ? [row.status.eq("reviewing")] : []),
      ...(bucket === "Escalated" ? [row.status.eq("escalated")] : []),
      ...(bucket === "High priority"
        ? [
            row.status.in(["pending", "reviewing", "escalated"]),
            or(
              row.category.in(urgentCategories),
              row.detail.eq("Non-consensual intimate content")
            ),
          ]
        : []),
      ...(bucket === "Resolved"
        ? [
            row.status.in([
              "hidden",
              "restored",
              "restricted",
              "warned",
              "labeled",
              "locked",
              "removed",
              "reversed",
              "upheld",
              "withdrawn",
            ]),
          ]
        : []),
      ...(bucket === "Dismissed" ? [row.status.eq("dismissed")] : []),
      ...(bucket === "Appeals" ? [row.status.eq("appealed")] : []),
      ...(bucket === "Global posts"
        ? [
            row.communityId.isNull(),
            or(row.target.like("post:%"), row.target.like("gust:%")),
          ]
        : []),
      ...(bucket === "Community reports"
        ? [
            or(
              row.communityId.isNotNull(),
              row.target.like("community:%"),
              row.target.like("communityPost:%"),
              row.target.like("chat:%")
            ),
          ]
        : []),
      ...(bucket === "External networks"
        ? [
            or(
              row.target.like("https://%"),
              row.target.like("at://%"),
              row.target.like("did:%")
            ),
          ]
        : []),
      ...(category ? [row.category.eq(category)] : []),
      ...(kind ? [row.target.like(`${kind}:%`)] : []),
      ...(age === "Past day" ? [row.createdAt.gte(dayAgo)] : []),
      ...(age === "Past week" ? [row.createdAt.gte(weekAgo)] : []),
      ...(age === "Over a week" ? [row.createdAt.lt(weekAgo)] : []),
      ...(status ? [row.status.eq(status)] : []),
      ...(boundary
        ? [
            or(
              oldest
                ? row.createdAt.gt(boundary.createdAt)
                : row.createdAt.lt(boundary.createdAt),
              and(
                row.createdAt.eq(boundary.createdAt),
                oldest ? row.id.gt(boundary.id) : row.id.lt(boundary.id)
              )
            ),
          ]
        : [])
    )
  )
    .orderBy([
      (row) => (oldest ? row.createdAt.asc() : row.createdAt.desc()),
      (row) => (oldest ? row.id.asc() : row.id.desc()),
    ])
    .limit(26)
    .all();
  const page = rows.slice(0, 25);
  const communityIds = page.flatMap((row) =>
    row.communityId ? [row.communityId] : []
  );
  const communities =
    queue && communityIds.length
      ? await db.Communities.select("id", "name")
          .where((c) => c.id.in(communityIds))
          .all()
      : [];
  const related = new Map<
    string,
    { relatedCount: number; recentCount: number }
  >();
  if (queue && user.role === "admin" && page.length) {
    const targets = page.map((row) => row.target);
    const since = toPrismaDateTime(new Date(Date.now() - 3_600_000));
    const reports = db.SafetyCases.where((row) => row.target.in(targets));
    const [total, recent] = await Promise.all([
      reports.groupBy("target").aggregate((a) => ({ total: a.count() })),
      reports
        .where((row) => row.createdAt.gte(since))
        .groupBy("target")
        .aggregate((a) => ({ total: a.count() })),
    ]);
    for (const entry of total) {
      related.set(entry.target, {
        relatedCount: Number(entry.total),
        recentCount: Number(
          recent.find((r) => r.target === entry.target)?.total ?? 0
        ),
      });
    }
  }
  const histories = new Map<string, { action: string; createdAt: string }[]>();
  if ((queue || view === "account") && page.length) {
    const events = await db.SafetyEvents.select("caseId", "action", "createdAt")
      .where((e) => e.caseId.in(page.map((row) => row.id)))
      .orderBy((e) => e.version.asc())
      .all();
    for (const event of events) {
      const history = histories.get(event.caseId) ?? [];
      history.push({
        action: event.action,
        createdAt: fromPrismaDateTime(event.createdAt).toISOString(),
      });
      histories.set(event.caseId, history);
    }
  }
  const notes =
    queue && user.role === "admin" && page.length
      ? await db.SafetyEvents.select("caseId", "reason")
          .where((event) =>
            and(
              event.caseId.in(page.map((row) => row.id)),
              event.action.in(["note", "escalate", "escalateAppeal"])
            )
          )
          .orderBy((event) => event.version.asc())
          .all()
      : [];
  const appeals =
    (queue || view === "account") && page.length
      ? await db.SafetyEvents.select("caseId", "reason", "action")
          .where((e) =>
            and(
              e.caseId.in(page.map((row) => row.id)),
              e.action.in([
                "appeal",
                "requestContext",
                "provideContext",
                "accept",
                "reject",
              ])
            )
          )
          .all()
      : [];
  return respond({
    staff: staff(user.role) || Boolean(membership),
    admin: user.role === "admin",
    communityOnly: local && Boolean(membership),
    cursor: rows.length > 25 ? page.at(-1)?.id : null,
    rows: page.map((row) => ({
      id: row.id,
      target: row.target,
      category: row.category,
      createdAt: fromPrismaDateTime(row.createdAt).toISOString(),
      version: queue || view === "account" ? row.version : 0,
      status:
        queue || view === "account" ? row.status : publicStatus(row.status),
      ...(queue
        ? {
            ...related.get(row.target),
            communityOnly: local,
            communityName: communities.find((c) => c.id === row.communityId)
              ?.name,
            subjectId: user.role === "admin" ? row.subjectId : undefined,
            assignedTo: row.assignedTo,
            assignedToMe: row.assignedTo === user.id,
            canEscalateAppeal: user.role === "safety_reviewer",
            canReassign: user.role === "admin",
            canRestrict: user.role === "admin",
            internalNotes: notes
              .filter((note) => note.caseId === row.id)
              .map((note) => note.reason),
            detail: row.detail,
            explanation: user.role === "admin" ? row.explanation : undefined,
            appeal:
              local || user.role === "safety_moderator"
                ? undefined
                : appeals.find(
                    (a) => a.caseId === row.id && a.action === "appeal"
                  )?.reason,
          }
        : {}),
      ...(queue || view === "account"
        ? {
            ...(queue && (local || user.role === "safety_moderator")
              ? {}
              : {
                  question: appeals.find(
                    (a) => a.caseId === row.id && a.action === "requestContext"
                  )?.reason,
                  response: appeals.find(
                    (a) => a.caseId === row.id && a.action === "provideContext"
                  )?.reason,
                  outcome: appeals.find(
                    (a) =>
                      a.caseId === row.id &&
                      ["accept", "reject"].includes(a.action)
                  )?.reason,
                }),
            decision: row.decision,
            decidedAt: row.decidedAt
              ? fromPrismaDateTime(row.decidedAt).toISOString()
              : undefined,
            restriction: histories
              .get(row.id)
              ?.find((e) => isRestriction(e.action))?.action,
            expiresAt:
              row.decidedAt &&
              histories.get(row.id)?.some((e) => isRestriction(e.action))
                ? new Date(
                    fromPrismaDateTime(row.decidedAt).getTime() +
                      restrictionLifetime
                  ).toISOString()
                : undefined,
            history: queue && !local ? histories.get(row.id) : undefined,
          }
        : {}),
    })),
  });
}
