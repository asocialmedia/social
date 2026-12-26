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
import { deletionSql } from "./account-deletion-queries";
import { accountDeletionOwnership } from "./account-deletion-request";
import { eraseRelayAccount, relayErasureConfigured } from "./relay-erasure";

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
    deletionSql.purge.sharedKey,
    [key],
    { used: "pg/bool@1" }
  );
  return rows[0]?.used;
}

function finalize(userId: string, relayPending: boolean) {
  return prisma.transaction(async (tx) => {
    const run = (sql: string) => rawExecute(sql, [userId], tx);
    const { rows } = await rawQuery<{ purgeAt: Date; due: boolean }>(
      deletionSql.purge.lockRequest,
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
      if (relayPending) {
        return "erase-relay";
      }
      await redactAccountContent(tx, userId, request.purgeAt);
      await run(deletionSql.content.removeMedia);
    }
    const remaining = await tx.orm.public.AccountDeletionObjects.where({
      userId,
    }).first();
    if (remaining || !request.due) {
      await run(
        remaining
          ? deletionSql.purge.resumeObjects
          : deletionSql.purge.awaitDeadline
      );
      return;
    }
    await run(deletionSql.purge.forgetActor);
    await run(deletionSql.purge.forgetTarget);
    await run(deletionSql.purge.removeChangeAudience);
    await run(deletionSql.purge.removeSearchAudience);
    await run(deletionSql.purge.removeViewConfirmations);
    await run(deletionSql.purge.forgetModerator);
    await run(deletionSql.purge.forgetAuraTarget);
    await run(deletionSql.purge.removeChatAudit);
    await run(deletionSql.purge.removeEmptyChats);
    // A missing request alone cannot establish that finalization succeeded.
    await run(deletionSql.purge.confirmCompletion);
    await tx.orm.public.AccountDeletionRequests.where({ userId }).deleteFirst();
    await tx.orm.public.Users.where({ id: userId }).deleteFirst();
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
  if ((await finalize(userId, relayErasureConfigured())) === "erase-relay") {
    // Release the row lock during network I/O and recheck eligibility before final deletion.
    await eraseRelayAccount(userId);
    await finalize(userId, false);
  }
}

export async function sweepAccountDeletions() {
  await rawExecute(deletionSql.purge.expireClaims);
  const { rows } = await rawQuery<{ userId: string }>(
    deletionSql.purge.leaseRequests,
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
