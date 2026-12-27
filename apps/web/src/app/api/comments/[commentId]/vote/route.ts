import {
  and,
  findVisibleCommentPost,
  externalTargetHidden,
  visibleAccount,
  fromPrismaDateTime,
  invalidateAuraSignals,
  prisma,
  settleVoteTransition,
} from "@asm/db";
import type { CommentVoteInfo, PrismaTransaction } from "@asm/db";

import {
  runSerializableTransaction,
  TransactionRetryError,
} from "@/lib/aura/db-transactions";
import { getSessionFromApi } from "@/lib/auth/session";
import { areBlocked } from "@/lib/moderation/relationships";
import {
  flushNotificationEvents,
  newNotificationEvents,
  resetNotificationEvents,
} from "@/lib/notifications/deferred-events";
import { readMastodonResource } from "@/lib/protocols/mastodon-service";
import { worldEddieVote } from "@/lib/world/eddie-votes";

const VALID_VOTE_VALUES = new Set([-1, 0, 1]);
const MAX_CAS_ATTEMPTS = 8;

async function updateCommentAuraWithCas(
  tx: PrismaTransaction,
  commentId: string,
  delta: number,
  attemptsRemaining = MAX_CAS_ATTEMPTS
): Promise<void> {
  const comment = await tx.orm.public.Comments.select("aura")
    .where({ id: commentId })
    .first();
  if (!comment) {
    return;
  }
  const updated = await tx.orm.public.Comments.where((candidate) =>
    and(candidate.id.eq(commentId), candidate.aura.eq(comment.aura))
  ).updateAndCount({ aura: comment.aura + delta });
  if (updated === 1) {
    return;
  }
  if (attemptsRemaining <= 1) {
    throw new TransactionRetryError();
  }
  return updateCommentAuraWithCas(tx, commentId, delta, attemptsRemaining - 1);
}

// ASM eddies on an external post have no native post or comment foreign key.
// Keep their score scoped to the eddie, with one position per viewer.
async function externalVote(
  commentId: string,
  userId: string,
  value?: number,
  signal?: AbortSignal
) {
  // Check the origin outside the transaction. The vote stays local and undo
  // still works during an outage or after a source has withdrawn the post.
  let verifiedUri: string | undefined;
  if (value === 1 || value === -1) {
    const target = await prisma.orm.public.ExternalComments.where({
      id: commentId,
      deleted: false,
    })
      .where((row) => row.user.some(visibleAccount(userId)))
      .select("id")
      .include("externalPost", (post) =>
        post.select("source", "uri", "authorId", "available")
      )
      .first();
    const root = target?.externalPost;
    if (root?.source === "mastodon") {
      if (
        !root.available ||
        (await externalTargetHidden(root.uri)) ||
        (await prisma.orm.public.ExternalBlocks.where({
          userId,
          authorDid: root.authorId,
        }).first())
      ) {
        return Response.json({ error: "Comment not found" }, { status: 404 });
      }
      const current = await readMastodonResource(
        { kind: "status", uri: root.uri },
        signal ?? AbortSignal.timeout(9000)
      ).catch(() => { /* empty */ });
      if (!current) {
        return Response.json(
          { error: "Mastodon is temporarily unavailable" },
          { status: 503 }
        );
      }
      if (
        current.post?.id !== root.uri ||
        current.post.author.id !== root.authorId
      ) {
        return Response.json({ error: "Comment not found" }, { status: 404 });
      }
      verifiedUri = root.uri;
    }
  }
  const result = await runSerializableTransaction(async (tx) => {
    const comment = await tx.orm.public.ExternalComments.where((c) =>
      c.user.some(visibleAccount(userId))
    )
      .where({
        id: commentId,
        deleted: false,
      })
      .select("userId")
      .include("externalPost", (post) =>
        post.select("uri", "authorId", "available", "source")
      )
      .first();
    const source = comment?.externalPost;

    if (
      !comment?.userId ||
      !source ||
      (!source.available && (source.source !== "mastodon" || value !== 0)) ||
      (source.source === "mastodon" &&
        (value === 1 || value === -1) &&
        source.uri !== verifiedUri) ||
      (await externalTargetHidden(source.uri)) ||
      (await tx.orm.public.ExternalBlocks.where({
        userId,
        authorDid: source.authorId,
      }).first())
    ) {
      return null;
    }
    const votes = tx.orm.public.ExternalCommentVotes;
    if (value === 0) {
      await votes.where({ commentId, userId }).deleteAndCount();
    } else if (value !== undefined) {
      await votes.upsert({
        conflictOn: ["commentId", "userId"],
        create: { commentId, userId, value },
        update: { value },
      });
    }
    const positions = votes.where({ commentId });
    const [score, mine] = await Promise.all([
      positions.aggregate((aggregate) => ({ aura: aggregate.sum("value") })),
      positions.where({ userId }).select("value").first(),
    ]);
    return { aura: score.aura ?? 0, userVote: mine?.value ?? 0 };
  });
  return result
    ? Response.json(result)
    : Response.json({ error: "Comment not found" }, { status: 404 });
}

export async function GET(
  _req: Request,
  props: { params: Promise<{ commentId: string }> }
) {
  const { commentId } = await props.params;
  const session = await getSessionFromApi();
  const user = session?.user;
  if (!user) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  if (new URL(_req.url).searchParams.get("world") === "1") {
    return worldEddieVote(commentId, user.id);
  }
  if (new URL(_req.url).searchParams.get("external") === "1") {
    return externalVote(commentId, user.id);
  }
  // The comment's post must be readable first: this endpoint exposes aura and
  // the viewer's own vote state, which belong to a thread they cannot see.
  const visible = await findVisibleCommentPost(commentId, user.id);
  if (!visible) {
    return Response.json({ error: "Comment not found" }, { status: 404 });
  }

  const comment = await prisma.orm.public.Comments.select("aura")
    .where({ id: commentId })
    .first();

  if (!comment) {
    return Response.json({ error: "Comment not found" }, { status: 404 });
  }

  const vote = await prisma.orm.public.CommentVotes.select("value")
    .where((candidate) =>
      and(candidate.commentId.eq(commentId), candidate.userId.eq(user.id))
    )
    .first();

  const voteInfo: CommentVoteInfo = {
    aura: comment.aura,
    userVote: vote?.value || 0,
  };

  return Response.json(voteInfo);
}

export async function POST(
  request: Request,
  props: { params: Promise<{ commentId: string }> }
) {
  const { commentId } = await props.params;
  const session = await getSessionFromApi();
  const user = session?.user;
  if (!user) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { value } = (await request.json()) as { value?: number };
  if (typeof value !== "number" || !VALID_VOTE_VALUES.has(value)) {
    return Response.json({ error: "Invalid vote value" }, { status: 400 });
  }

  if (new URL(request.url).searchParams.get("world") === "1") {
    return worldEddieVote(commentId, user.id, value);
  }
  if (new URL(request.url).searchParams.get("external") === "1") {
    return externalVote(commentId, user.id, value, request.signal);
  }
  // Voting is a state change on the comment's post (aura plus a notification to
  // its author), so the post must be readable before anything is written. A
  // stranger could otherwise move aura inside a community they cannot see.
  if (!(await findVisibleCommentPost(commentId, user.id))) {
    return Response.json({ error: "Comment not found" }, { status: 404 });
  }

  let affectedAuthorId: string | null = null;
  try {
    const notificationEvents = newNotificationEvents();
    const result = await runSerializableTransaction(async (tx) => {
      resetNotificationEvents(notificationEvents);
      const comment = await tx.orm.public.Comments.select(
        "aura",
        "id",
        "postId",
        "userId"
      )
        .where({ id: commentId })
        .first();
      if (!comment?.userId || (await areBlocked(user.id, comment.userId, tx))) {
        return null;
      }

      const [existingVote, actor] = await Promise.all([
        tx.orm.public.CommentVotes.where((vote) =>
          and(vote.commentId.eq(commentId), vote.userId.eq(user.id))
        ).first(),
        tx.orm.public.Users.select("aura", "createdAt")
          .where({ id: user.id })
          .first(),
      ]);
      if (!actor) {
        return null;
      }

      const oldValue = existingVote?.value ?? 0;
      affectedAuthorId = comment.userId;

      const positions = await settleVoteTransition(tx, {
        actor: {
          aura: actor.aura,
          createdAt: fromPrismaDateTime(actor.createdAt),
        },
        actorId: user.id,
        commentId,
        newValue: value,
        oldValue,
        positions: {
          awardedAura: existingVote?.awardedAura ?? 0,
          mutingCostAura: existingVote?.mutingCostAura ?? 0,
        },
        postId: comment.postId,
        recipientId: comment.userId,
        types: {
          amplifyApplied: "COMMENT_VOTE",
          amplifyRemoved: "COMMENT_VOTE_REMOVED",
          muteApplied: "COMMENT_VOTE_REMOVED",
        },
      });

      if (value === 0) {
        if (existingVote) {
          const removed = await tx.orm.public.CommentVotes.where((vote) =>
            and(
              vote.commentId.eq(commentId),
              vote.userId.eq(user.id),
              vote.value.eq(oldValue)
            )
          ).deleteAndCount();
          if (removed !== 1) {
            throw new TransactionRetryError();
          }
        }
      } else if (existingVote) {
        const updated = await tx.orm.public.CommentVotes.where((vote) =>
          and(
            vote.commentId.eq(commentId),
            vote.userId.eq(user.id),
            vote.value.eq(oldValue)
          )
        ).updateAndCount({
          awardedAura: positions.awardedAura,
          mutingCostAura: positions.mutingCostAura,
          value,
        });
        if (updated !== 1) {
          throw new TransactionRetryError();
        }
      } else {
        await tx.orm.public.CommentVotes.create({
          awardedAura: positions.awardedAura,
          commentId,
          mutingCostAura: positions.mutingCostAura,
          userId: user.id,
          value,
        });
      }

      const auraDelta = value - oldValue;
      if (auraDelta !== 0) {
        await updateCommentAuraWithCas(tx, commentId, auraDelta);
      }

      // Only notify others, never yourself.
      const authorId = comment.userId;
      const isSelfVote = authorId === user.id;
      let wasAmplified = false;
      let wasAmplifyRemoved = false;
      if (!isSelfVote) {
        if (value === 1 && oldValue !== 1) {
          wasAmplified = true;
          const amplifyNotification = await tx.orm.public.Notifications.select(
            "id"
          ).create({
            _type: "AMPLIFY",
            commentId,
            issuerId: user.id,
            postId: comment.postId,
            recipientId: comment.userId,
          });
          notificationEvents.created.push({
            notificationId: amplifyNotification.id,
            recipientId: comment.userId,
          });
        } else if (value !== 1 && oldValue === 1) {
          wasAmplifyRemoved = true;
          await tx.orm.public.Notifications.where((notification) =>
            and(
              notification.commentId.eq(commentId),
              notification.issuerId.eq(user.id),
              notification.postId.eq(comment.postId),
              notification.recipientId.eq(authorId),
              notification._type.eq("AMPLIFY")
            )
          ).deleteFirst();
          notificationEvents.deleted.push(comment.userId);
        }
      }

      const updated = await tx.orm.public.Comments.select("aura")
        .where({ id: commentId })
        .first();

      return {
        aura: updated?.aura ?? comment.aura,
        postId: comment.postId,
        userVote: value === 0 ? 0 : value,
        wasAmplified,
        wasAmplifyRemoved,
      };
    });

    // Committed: now the worker can see the rows it is told about.
    flushNotificationEvents(notificationEvents, "comment amplify");

    if (!result) {
      return Response.json({ error: "Comment not found" }, { status: 404 });
    }

    if (affectedAuthorId) {
      // Fire-and-forget: signals serve ranking heuristics and fall back to a
      // TTL refresh, so a failed invalidation only costs freshness.
      try {
        await invalidateAuraSignals([affectedAuthorId, user.id]);
      } catch (error) {
        console.error("Failed to invalidate aura signals:", error);
      }
    }

    const voteInfo: CommentVoteInfo = {
      aura: result.aura,
      userVote: result.userVote,
    };

    return Response.json(voteInfo);
  } catch (error) {
    console.error(error);
    return Response.json({ error: "Internal server error" }, { status: 500 });
  }
}

export async function DELETE(
  request: Request,
  props: { params: Promise<{ commentId: string }> }
) {
  const { commentId } = await props.params;
  const session = await getSessionFromApi();
  const user = session?.user;
  if (!user) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  if (new URL(request.url).searchParams.get("world") === "1") {
    return worldEddieVote(commentId, user.id, 0);
  }
  if (new URL(request.url).searchParams.get("external") === "1") {
    return externalVote(commentId, user.id, 0);
  }
  try {
    const notificationEvents = newNotificationEvents();
    const result = await runSerializableTransaction(async (tx) => {
      resetNotificationEvents(notificationEvents);
      const comment = await tx.orm.public.Comments.select(
        "aura",
        "postId",
        "userId"
      )
        .where({ id: commentId })
        .first();
      if (!comment?.userId) {
        return null;
      }

      const [existingVote, actor] = await Promise.all([
        tx.orm.public.CommentVotes.where((vote) =>
          and(vote.commentId.eq(commentId), vote.userId.eq(user.id))
        ).first(),
        tx.orm.public.Users.select("aura", "createdAt")
          .where({ id: user.id })
          .first(),
      ]);
      if (!actor) {
        return null;
      }

      const oldValue = existingVote?.value ?? 0;

      await settleVoteTransition(tx, {
        actor: {
          aura: actor.aura,
          createdAt: fromPrismaDateTime(actor.createdAt),
        },
        actorId: user.id,
        commentId,
        newValue: 0,
        oldValue,
        positions: {
          awardedAura: existingVote?.awardedAura ?? 0,
          mutingCostAura: existingVote?.mutingCostAura ?? 0,
        },
        postId: comment.postId,
        recipientId: comment.userId,
        types: {
          amplifyApplied: "COMMENT_VOTE",
          amplifyRemoved: "COMMENT_VOTE_REMOVED",
          muteApplied: "COMMENT_VOTE_REMOVED",
        },
      });

      if (existingVote) {
        const removed = await tx.orm.public.CommentVotes.where((vote) =>
          and(
            vote.commentId.eq(commentId),
            vote.userId.eq(user.id),
            vote.value.eq(oldValue)
          )
        ).deleteAndCount();
        if (removed !== 1) {
          throw new TransactionRetryError();
        }
      }

      const auraDelta = 0 - oldValue;
      if (auraDelta !== 0) {
        await updateCommentAuraWithCas(tx, commentId, auraDelta);
      }

      // Only notify others, never yourself.
      const authorId = comment.userId;
      const isSelfVote = authorId === user.id;
      if (oldValue === 1 && !isSelfVote) {
        await tx.orm.public.Notifications.where((notification) =>
          and(
            notification.commentId.eq(commentId),
            notification.issuerId.eq(user.id),
            notification.postId.eq(comment.postId),
            notification.recipientId.eq(authorId),
            notification._type.eq("AMPLIFY")
          )
        ).deleteFirst();
        notificationEvents.deleted.push(comment.userId);
      }

      const updated = await tx.orm.public.Comments.select("aura")
        .where({ id: commentId })
        .first();

      return { aura: updated?.aura ?? comment.aura, userVote: 0 };
    });

    // Committed: now the worker can see the rows it is told about.
    flushNotificationEvents(notificationEvents, "comment amplify");

    if (!result) {
      return Response.json({ error: "Comment not found" }, { status: 404 });
    }

    return Response.json(result satisfies CommentVoteInfo);
  } catch (error) {
    console.error(error);
    return Response.json({ error: "Internal server error" }, { status: 500 });
  }
}
