// oxlint-disable-next-line typescript/triple-slash-reference -- Workspace consumers need the SQL import declaration.
/// <reference path="../../sql.d.ts" />
import { createHash } from "node:crypto";

import type { ExternalPost } from "@asm/protocols/contracts";
import {
  externalObjectIdentity,
  mastodonInstance,
  mastodonPostId,
  mixedExternalPostSchema,
} from "@asm/protocols/discovery";
import { and } from "@prisma/orm-postgres/orm-client";
import { z } from "zod";

import externalInteractionsSql from "../../sql/protocols/external-interactions.sql" with { type: "text" };
import { getPostDataQuery, mapPostData } from "../client";
import { visibleAccount } from "../communities/visibility";
import { fromPrismaDateTime, toPrismaDateTime } from "../dates";
import { rawExecute } from "../messages/infrastructure/raw-sql";
import { readSqlBundle } from "../messages/infrastructure/sql-template";
import type { PrismaTransaction } from "../prisma";
import prisma from "../prisma";

const { interaction: interactionSql } = readSqlBundle(externalInteractionsSql, {
  interaction: ["lockTimeout", "statementTimeout", "lockPost"],
});

export function externalPostId(uri: string): string {
  const source = uri.startsWith("at://")
    ? "bluesky"
    : externalObjectIdentity(uri)?.source;
  if (!source) {
    throw new ExternalInteractionError(400, "invalid_external_uri");
  }
  return createHash("sha256").update(`${source}:${uri}`).digest("hex");
}

export class ExternalInteractionError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string) {
    super(code);
    this.name = "ExternalInteractionError";
    this.status = status;
    this.code = code;
  }
}

function validatedPost(post: ExternalPost, uri = post.id) {
  const parsed = mixedExternalPostSchema.safeParse(post);
  const identity = externalObjectIdentity(uri);
  if (
    !parsed.success ||
    !identity ||
    parsed.data.id !== uri ||
    parsed.data.source !== identity.source ||
    parsed.data.author.id !== identity.actor
  ) {
    throw new ExternalInteractionError(400, "identity_mismatch");
  }
  return parsed.data;
}

function durableSnapshot(post: ExternalPost) {
  // Mastodon interactions retain the reference only. Readers must revalidate with the origin.
  if (post.source === "mastodon") {
    return null;
  }
  const serialized = JSON.stringify({ ...post, asm: undefined });
  return z.json().parse(JSON.parse(serialized));
}

export async function externalPostStates(uris: string[], viewer = "") {
  if (uris.length > 50) {
    throw new ExternalInteractionError(400, "too_many_posts");
  }
  if (uris.length === 0) {
    return new Map<string, NonNullable<ExternalPost["asm"]>>();
  }
  const rows = await prisma.orm.public.ExternalPosts.select("uri")
    .where((post) => post.id.in(uris.map(externalPostId)))
    .include("comments", (comments) =>
      comments.where({ deleted: false }).count()
    )
    .include("responses", (responses) => responses.count())
    .include("engagements", (engagements) =>
      engagements.combine({
        amplifications: engagements.where({ amplified: true }).count(),
        viewer: engagements
          .where({ userId: viewer })
          .select("amplified", "bookmarked")
          .limit(1),
      })
    )
    .all();
  return new Map(
    rows.map((row) => [
      row.uri,
      {
        amplifications: row.engagements.amplifications,
        amplified: row.engagements.viewer[0]?.amplified ?? false,
        bookmarked: row.engagements.viewer[0]?.bookmarked ?? false,
        comments: row.comments,
        responses: row.responses,
      },
    ])
  );
}

export async function findExternalPost(uri: string) {
  return await prisma.orm.public.ExternalPosts.where({
    id: externalPostId(uri),
  }).first();
}

export async function retainExternalResponse(
  tx: PrismaTransaction,
  post: ExternalPost,
  userId: string
) {
  await rawExecute(interactionSql.lockTimeout, [], tx);
  await rawExecute(interactionSql.statementTimeout, [], tx);
  await rawExecute(
    interactionSql.lockPost,
    [`external-post:${externalPostId(post.id)}`],
    tx
  );
  const user = await tx.orm.public.Users.select("banned", "banExpires")
    .where({ id: userId })
    .first();
  if (
    !user ||
    (user.banned &&
      (!user.banExpires ||
        fromPrismaDateTime(user.banExpires).getTime() > Date.now()))
  ) {
    throw new ExternalInteractionError(403, "account_restricted");
  }
  const snapshot = validatedPost(post);
  const id = externalPostId(snapshot.id);
  const data = {
    available: true,
    checkedAt: toPrismaDateTime(new Date()),
    snapshot: durableSnapshot(snapshot),
  };
  if (Buffer.byteLength(JSON.stringify(data.snapshot)) > 65_536) {
    throw new ExternalInteractionError(413, "post_too_large");
  }
  await tx.orm.public.ExternalPosts.upsert({
    conflictOn: ["id"],
    create: {
      ...data,
      authorId: snapshot.author.id,
      id,
      source: snapshot.source,
      uri: snapshot.id,
    },
    update: data,
  });
  return id;
}

export async function externalResponses(
  uri: string,
  viewer: string,
  after?: { createdAt: string; id: string }
) {
  let query = getPostDataQuery(prisma.orm, viewer)
    .where({ communityId: null, externalParentId: externalPostId(uri) })
    .orderBy([(post) => post.createdAt.asc(), (post) => post.id.asc()])
    .limit(31);
  if (after) {
    query = query.cursor({
      createdAt: toPrismaDateTime(new Date(after.createdAt)),
      id: after.id,
    });
  }
  const rows = await query.all();
  const items = rows.slice(0, 30).map(mapPostData);
  const last = items.at(-1);
  return {
    cursor:
      rows.length > 30 && last
        ? { createdAt: last.createdAt.toISOString(), id: last.id }
        : null,
    items,
  };
}

// The canonical paths start with /users/ or /ap/. Skip the rest of this
// origin using the same (source, uri) keyset index as the reference sweep.
export async function nextSavedMastodonOrigin(after?: string) {
  const lower = after
    ? `https://${mastodonInstance.parse(after)}/z`
    : "https://";
  const next = await prisma.orm.public.ExternalPosts.select("uri")
    .where((row) => and(row.source.eq("mastodon"), row.uri.gt(lower)))
    .orderBy((row) => row.uri.asc())
    .first();
  return next
    ? mastodonInstance.parse(new URL(mastodonPostId.parse(next.uri)).hostname)
    : null;
}

// The (source, uri) unique index also supplies a stable keyset cursor. No
// snapshots, engagement records or reader identities enter the registry.
export async function savedMastodonReferences(
  instance: string,
  after?: string
) {
  const origin = mastodonInstance.parse(instance);
  const prefix = `https://${origin}/`;
  const lower = after ? mastodonPostId.parse(after) : prefix;
  if (!lower.startsWith(prefix)) {
    throw new Error("Invalid reference cursor");
  }
  const rows = await prisma.orm.public.ExternalPosts.select("uri")
    .where((row) =>
      and(
        row.source.eq("mastodon"),
        row.uri.like(`${prefix}%`),
        row.uri.gt(lower)
      )
    )
    .orderBy((row) => row.uri.asc())
    .limit(13)
    .all();
  return {
    refs: rows.slice(0, 12).map((row) => row.uri),
    more: rows.length > 12,
  };
}

export async function refreshExternalPost(
  uri: string,
  post: ExternalPost | null
) {
  await prisma.orm.public.ExternalPosts.where({
    id: externalPostId(uri),
  }).updateFirst({
    available: post !== null,
    checkedAt: toPrismaDateTime(new Date()),
    snapshot: post ? durableSnapshot(validatedPost(post, uri)) : null,
  });
}

export async function mutateExternalPost(input: {
  userId: string;
  uri: string;
  post?: ExternalPost;
  action: "bookmark" | "amplify" | "comment" | "delete_comment";
  active?: boolean;
  content?: string;
  requestId?: string;
  parentId?: string;
  commentId?: string;
}) {
  const id = externalPostId(input.uri);
  const snapshot = input.post
    ? validatedPost(input.post, input.uri)
    : undefined;
  if (
    !snapshot &&
    !input.uri.startsWith("at://") &&
    (input.active || input.action === "comment")
  ) {
    throw new ExternalInteractionError(410, "source_unavailable");
  }
  if (snapshot && Buffer.byteLength(JSON.stringify(snapshot)) > 65_536) {
    throw new ExternalInteractionError(413, "post_too_large");
  }
  await prisma.transaction(async (tx) => {
    await rawExecute(interactionSql.lockTimeout, [], tx);
    await rawExecute(interactionSql.statementTimeout, [], tx);
    // The canonical URI and primary key are both unique; serialize first inserts across either index.
    await rawExecute(interactionSql.lockPost, [`external-post:${id}`], tx);
    const user = await tx.orm.public.Users.select(
      "banned",
      "banExpires",
      "accountDeletionAcceptedAt"
    )
      .where({ id: input.userId })
      .forKeyShare()
      .first();
    if (
      !user ||
      user.accountDeletionAcceptedAt ||
      (user.banned &&
        (!user.banExpires ||
          fromPrismaDateTime(user.banExpires).getTime() > Date.now()))
    ) {
      throw new ExternalInteractionError(403, "account_restricted");
    }
    if (snapshot) {
      const data = {
        available: true,
        checkedAt: toPrismaDateTime(new Date()),
        snapshot: durableSnapshot(snapshot),
      };
      await tx.orm.public.ExternalPosts.upsert({
        conflictOn: ["id"],
        create: {
          ...data,
          authorId: snapshot.author.id,
          id,
          source: snapshot.source,
          uri: input.uri,
        },
        update: data,
      });
    } else {
      const existing = await tx.orm.public.ExternalPosts.select("id")
        .where({ id })
        .first();
      if (!existing) {
        if (input.active !== true) {
          return;
        }
        const authorDid = input.uri.replace("at://", "").split("/")[0] ?? "";
        await tx.orm.public.ExternalPosts.upsert({
          conflictOn: ["id"],
          create: {
            authorId: authorDid,
            available: true,
            checkedAt: toPrismaDateTime(new Date()),
            id,
            snapshot: null,
            source: "bluesky",
            uri: input.uri,
          },
          update: {},
        });
      }
    }
    if (input.action === "delete_comment") {
      await tx.orm.public.ExternalComments.where((comment) =>
        and(
          comment.id.eq(input.commentId ?? ""),
          comment.userId.eq(input.userId),
          comment.externalPostId.eq(id)
        )
      ).updateFirst({ content: "", deleted: true });
    } else if (input.action === "comment") {
      if (
        !input.requestId ||
        !input.content?.trim() ||
        input.content.length > 1500
      ) {
        throw new ExternalInteractionError(400, "invalid_comment");
      }
      const existing = await tx.orm.public.ExternalComments.where({
        requestId: input.requestId,
        userId: input.userId,
      }).first();
      if (
        existing &&
        (existing.externalPostId !== id ||
          existing.parentId !== (input.parentId ?? null) ||
          existing.content !== input.content.trim())
      ) {
        throw new ExternalInteractionError(409, "idempotency_conflict");
      }
      if (input.parentId && !existing) {
        if (snapshot?.source !== "mastodon") {
          throw new ExternalInteractionError(400, "invalid_parent");
        }
        const parent = await tx.orm.public.ExternalComments.where({
          id: input.parentId,
          externalPostId: id,
          deleted: false,
        })
          .where((row) => row.user.some(visibleAccount(input.userId)))
          .select("id")
          .first();
        if (!parent) {
          throw new ExternalInteractionError(404, "parent_unavailable");
        }
      }
      const saved = await tx.orm.public.ExternalComments.upsert({
        conflictOn: ["requestId", "userId"],
        create: {
          content: input.content.trim(),
          externalPostId: id,
          requestId: input.requestId,
          parentId: input.parentId ?? null,
          userId: input.userId,
        },
        update: {},
      });
      if (
        saved.externalPostId !== id ||
        saved.parentId !== (input.parentId ?? null) ||
        saved.content !== input.content.trim()
      ) {
        throw new ExternalInteractionError(409, "idempotency_conflict");
      }
    } else {
      const engagement =
        input.action === "amplify"
          ? await tx.orm.public.ExternalEngagements.where({
              externalPostId: id,
              userId: input.userId,
            })
              .select("amplified")
              .first()
          : null;
      const now = toPrismaDateTime(new Date());
      const update =
        input.action === "bookmark"
          ? { bookmarked: input.active === true }
          : {
              amplified: input.active === true,
              ...(input.active === true && !engagement?.amplified
                ? { amplifiedAt: now }
                : {}),
            };
      await tx.orm.public.ExternalEngagements.upsert({
        conflictOn: ["externalPostId", "userId"],
        create: {
          amplified: false,
          amplifiedAt: now,
          bookmarked: false,
          externalPostId: id,
          userId: input.userId,
          ...update,
        },
        update: { ...update, updatedAt: toPrismaDateTime(new Date()) },
      });
    }
  });
  const states = await externalPostStates([input.uri], input.userId);
  return (
    states.get(input.uri) ?? {
      amplifications: 0,
      amplified: false,
      bookmarked: false,
      comments: 0,
    }
  );
}

export async function externalComments(
  uri: string,
  after?: { createdAt: string; id: string },
  viewer?: string
) {
  let query = prisma.orm.public.ExternalComments.where({
    externalPostId: externalPostId(uri),
  })
    .select("id", "content", "userId", "createdAt", "deleted", "parentId")
    .include("votes", (votes) =>
      votes.combine({
        up: votes.where({ value: 1 }).count(),
        down: votes.where({ value: -1 }).count(),
        viewer: votes
          .where({ userId: viewer ?? "" })
          .select("value")
          .limit(1),
      })
    )
    .include("user", (user) =>
      user.select("id", "username", "displayName", "avatarUrl")
    )
    .orderBy([
      (comment) => comment.createdAt.asc(),
      (comment) => comment.id.asc(),
    ])
    .limit(31);
  query = query.where((comment) =>
    comment.user.some(visibleAccount(viewer ?? ""))
  );
  if (after) {
    query = query.cursor({
      createdAt: toPrismaDateTime(new Date(after.createdAt)),
      id: after.id,
    });
  }
  const rows = await query.all();
  const items = rows.slice(0, 30).map(({ votes, ...row }) => ({
    ...row,
    aura: votes.up - votes.down,
    userVote: votes.viewer[0]?.value ?? 0,
    ...(row.userId === null
      ? { accountDeleted: true, content: "", deleted: true, user: null }
      : {}),
    createdAt: fromPrismaDateTime(row.createdAt).toISOString(),
  }));
  const last = items.at(-1);
  return {
    cursor:
      rows.length > 30 && last
        ? { createdAt: last.createdAt, id: last.id }
        : null,
    items,
  };
}

export async function externalLibrary(
  userId: string,
  kind: "bookmarks" | "amplified",
  after?: { updatedAt: string; externalPostId: string },
  federated = false
) {
  let query = prisma.orm.public.ExternalEngagements.where((entry) =>
    and(
      entry.userId.eq(userId),
      kind === "bookmarks"
        ? entry.bookmarked.eq(true)
        : entry.amplified.eq(true)
    )
  )
    .select("externalPostId", "updatedAt", "amplifiedAt")
    .include("externalPost", (post) =>
      post.select("uri", "snapshot", "available", "checkedAt")
    )
    .orderBy([
      (entry) =>
        kind === "amplified"
          ? entry.amplifiedAt.desc()
          : entry.updatedAt.desc(),
      (entry) => entry.externalPostId.desc(),
    ])
    .limit(21);
  if (!federated) {
    query = query.where((entry) =>
      entry.externalPost.some((post) => post.source.eq("bluesky"))
    );
  }
  if (after) {
    query = query.cursor({
      externalPostId: after.externalPostId,
      ...(kind === "amplified"
        ? { amplifiedAt: toPrismaDateTime(new Date(after.updatedAt)) }
        : { updatedAt: toPrismaDateTime(new Date(after.updatedAt)) }),
    });
  }
  const rows = await query.all();
  const items = rows.slice(0, 20).flatMap((row) =>
    row.externalPost
      ? [
          {
            ...row.externalPost,
            checkedAt: fromPrismaDateTime(
              row.externalPost.checkedAt
            ).toISOString(),
          },
        ]
      : []
  );
  const last = rows.slice(0, 20).at(-1);
  return {
    cursor:
      rows.length > 20 && last
        ? {
            externalPostId: last.externalPostId,
            updatedAt: fromPrismaDateTime(
              kind === "amplified" ? last.amplifiedAt : last.updatedAt
            ).toISOString(),
          }
        : null,
    items,
  };
}

export async function upsertExternalPostSnapshot(
  post: ExternalPost
): Promise<string> {
  const snapshot = validatedPost(post);
  const id = externalPostId(snapshot.id);
  const data = {
    available: true,
    checkedAt: toPrismaDateTime(new Date()),
    snapshot: durableSnapshot(snapshot),
  };
  await prisma.orm.public.ExternalPosts.upsert({
    conflictOn: ["id"],
    create: {
      ...data,
      authorId: snapshot.author.id,
      id,
      source: snapshot.source,
      uri: snapshot.id,
    },
    update: data,
  });
  return id;
}

export async function recordExternalPostVisit(
  userId: string,
  post: ExternalPost
): Promise<string> {
  const id = await upsertExternalPostSnapshot(post);
  await prisma.orm.public.ExternalEngagements.upsert({
    conflictOn: ["externalPostId", "userId"],
    create: {
      amplified: false,
      amplifiedAt: toPrismaDateTime(new Date()),
      bookmarked: false,
      externalPostId: id,
      updatedAt: toPrismaDateTime(new Date()),
      userId,
    },
    update: {
      updatedAt: toPrismaDateTime(new Date()),
    },
  });
  return id;
}
