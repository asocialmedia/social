import {
  DeleteObjectCommand,
  GetBucketVersioningCommand,
  ListObjectsV2Command,
  ListObjectVersionsCommand,
} from "@aws-sdk/client-s3";

import { rawExecute, rawQuery } from "../messages/infrastructure/raw-sql";
import prisma from "../prisma";
import { asmobClient, ASMOB_BUCKET, deleteObject } from "../storage";
import { redactAccountContent } from "./account-deletion-content";
import { accountDeletionOwnership } from "./account-deletion-request";

const Bucket = ASMOB_BUCKET;
interface ObjectEntry {
  key: string;
  mediaId: string | null;
}

async function eraseVersions(key: string, prefix: boolean) {
  const page = await asmobClient.send(
    new ListObjectVersionsCommand({ Bucket, Prefix: key, MaxKeys: 100 })
  );
  const entries = [
    ...(page.Versions ?? []),
    ...(page.DeleteMarkers ?? []),
  ].filter((entry) => entry.Key && (prefix || entry.Key === key));
  await Promise.all(
    entries.map(async (entry) => {
      if (!entry.VersionId) {
        throw new Error("Missing object version");
      }
      await asmobClient.send(
        new DeleteObjectCommand({
          Bucket,
          Key: entry.Key,
          VersionId: entry.VersionId,
        })
      );
    })
  );
  if (page.IsTruncated && entries.length) {
    await eraseVersions(key, prefix);
  }
}

async function eraseSegments(prefix: string) {
  const page = await asmobClient.send(
    new ListObjectsV2Command({ Bucket, Prefix: prefix, MaxKeys: 100 })
  );
  await Promise.all(
    (page.Contents ?? []).map((entry) => entry.Key && deleteObject(entry.Key))
  );
  if (page.IsTruncated) {
    await eraseSegments(prefix);
  }
}

async function eraseStorageObject({ key, mediaId }: ObjectEntry) {
  const versions = await asmobClient.send(
    new GetBucketVersioningCommand({ Bucket })
  );
  const playlist =
    key.endsWith(".m3u8") &&
    mediaId &&
    key.startsWith("derived/") &&
    key.includes(`/${mediaId}/`);
  const prefix = key.slice(0, key.lastIndexOf("/") + 1);
  if (versions.Status) {
    await eraseVersions(playlist ? prefix : key, Boolean(playlist));
  } else if (playlist) {
    await eraseSegments(prefix);
  } else {
    await deleteObject(key);
  }
}

async function sharedKey(key: string) {
  const { rows } = await rawQuery<{ used: boolean }>(
    `SELECT EXISTS(
 SELECT 1 FROM post_media WHERE $1 IN (key,"originalKey","publishedKey","thumbnailKey","customThumbnailKey","captionsKey")
 UNION ALL SELECT 1 FROM post_media_derivatives WHERE key=$1
 UNION ALL SELECT 1 FROM users WHERE $1 IN ("avatarKey","bannerKey")
 UNION ALL SELECT 1 FROM communities WHERE $1 IN ("avatarKey","bannerKey")
 UNION ALL SELECT 1 FROM message_conversations WHERE "wallpaperKey"=$1
 UNION ALL SELECT 1 FROM message_conversation_members WHERE "wallpaperKey"=$1
 UNION ALL SELECT 1 FROM message_export_jobs WHERE "objectKey"=$1
 ) AS used`,
    [key],
    { used: "pg/bool@1" }
  );
  return rows[0]?.used;
}

async function finalize(userId: string) {
  await prisma.transaction(async (tx) => {
    const run = (sql: string) => rawExecute(sql, [userId], tx);
    const { rows } = await rawQuery<{ purgeAt: Date; due: boolean }>(
      `SELECT "purgeAt","purgeAt" <= clock_timestamp() AT TIME ZONE 'UTC' AS due
 FROM account_deletion_requests r JOIN users u ON u.id=r."userId"
 WHERE r."userId"=$1 AND u."accountDeletionAcceptedAt" IS NOT NULL FOR UPDATE`,
      [userId],
      { purgeAt: "pg/timestamp-temporal@1", due: "pg/bool@1" },
      tx
    );
    const [request] = rows;
    if (!request) {
      return;
    }
    if (request.due) {
      const ownership = await accountDeletionOwnership(userId, tx.orm);
      if (ownership.ownsCommunity || ownership.ownsDen) {
        throw new Error("Account still owns a shared space");
      }
      await redactAccountContent(tx, userId, request.purgeAt);
    }
    const remaining = await tx.orm.public.AccountDeletionObjects.where({
      userId,
    }).first();
    if (remaining || !request.due) {
      await run(
        remaining
          ? `UPDATE account_deletion_requests SET "nextAttemptAt"=clock_timestamp() AT TIME ZONE 'UTC' WHERE "userId"=$1`
          : `UPDATE account_deletion_requests SET "nextAttemptAt"="purgeAt" WHERE "userId"=$1`
      );
      return;
    }
    await run(
      `UPDATE message_conversation_membership_events SET "actorId"=NULL WHERE "actorId"=$1`
    );
    await run(
      `UPDATE message_conversation_membership_events SET "targetUserId"=NULL WHERE "targetUserId"=$1`
    );
    await run(
      `UPDATE message_conversation_changes SET "audienceUserIds"=array_remove("audienceUserIds",$1) WHERE $1=ANY("audienceUserIds")`
    );
    await run(
      `UPDATE message_search_outbox SET "audienceUserIds"=array_remove("audienceUserIds",$1) WHERE $1=ANY("audienceUserIds")`
    );
    await run(
      `DELETE FROM view_abuse_confirmations WHERE "userId"=$1 OR "moderatorId"=$1`
    );
    await run(
      `UPDATE view_aura_reversals SET "moderatorId"='sys-deleted' WHERE "moderatorId"=$1`
    );
    await run(
      `UPDATE aura_logs SET "targetUserId"=NULL WHERE "targetUserId"=$1`
    );
    await run(
      `DELETE FROM community_chat_audit WHERE "targetId"=$1 OR strpos(details::text,$1)>0`
    );
    await run(
      `DELETE FROM message_conversations c WHERE type='DM' AND "deletedPeerUntil" IS NOT NULL AND EXISTS(SELECT 1 FROM message_conversation_members WHERE "conversationId"=c.id AND "userId"=$1) AND NOT EXISTS(SELECT 1 FROM message_conversation_members WHERE "conversationId"=c.id AND "userId"<>$1)`
    );
    await tx.orm.public.AccountDeletionRequests.where({ userId }).delete();
    await tx.orm.public.Users.where({ id: userId }).delete();
  });
}

export async function processAccountDeletion(
  userId: string,
  erase = eraseStorageObject
) {
  const objects = await prisma.orm.public.AccountDeletionObjects.where({
    userId,
  })
    .limit(8)
    .all();
  const results = await Promise.allSettled(
    objects.map(async (object) => {
      if (!(await sharedKey(object.key))) {
        await erase(object);
      }
      await prisma.orm.public.AccountDeletionObjects.where({
        userId,
        key: object.key,
      }).deleteAndCount();
    })
  );
  if (results.some((result) => result.status === "rejected")) {
    throw new Error("Account object cleanup failed");
  }
  await finalize(userId);
}

export async function sweepAccountDeletions() {
  await rawExecute(
    `DELETE FROM account_deletion_reservations WHERE "expiresAt"<=clock_timestamp() AT TIME ZONE 'UTC'`
  );
  const { rows } = await rawQuery<{ userId: string }>(
    `UPDATE account_deletion_requests SET "nextAttemptAt"=(clock_timestamp() AT TIME ZONE 'UTC')+interval '5 minutes'
 WHERE "userId" IN (SELECT "userId" FROM account_deletion_requests WHERE "nextAttemptAt"<=clock_timestamp() AT TIME ZONE 'UTC'
 ORDER BY "nextAttemptAt" LIMIT 5 FOR UPDATE SKIP LOCKED) RETURNING "userId"`,
    [],
    { userId: "pg/text@1" }
  );
  const results = await Promise.allSettled(
    rows.map((row) => processAccountDeletion(row.userId))
  );
  const failed = results.filter(
    (result) => result.status === "rejected"
  ).length;
  if (failed) {
    throw new Error(`Account deletion retries pending: ${failed}`);
  }
  return rows.length;
}
