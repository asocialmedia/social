import { rawExecute } from "../messages/infrastructure/raw-sql";
import type { PrismaTransaction } from "../prisma";
import { redactAccountComments } from "./account-deletion";
import { deletionSql } from "./account-deletion-queries";

// A single non-login author for surviving shared structures. No former user ID
// or previous account metadata is attached to this row.
export const DELETED_AUTHOR_ID = "sys-deleted";

export async function captureAccountObjects(
  tx: PrismaTransaction,
  userId: string
) {
  // Lock parent rows before reading derivative keys. Keep tombstones through the
  // retention window so late publications can be collected at finalization.
  await rawExecute(deletionSql.content.transferDenAvatars, [userId], tx);
  await rawExecute(deletionSql.content.markMedia, [userId], tx);
  await rawExecute(deletionSql.content.inventoryObjects, [userId], tx);
  await rawExecute(deletionSql.content.scrubMedia, [userId], tx);
}

async function redactConversations(
  tx: PrismaTransaction,
  userId: string,
  purgeAt: Date
) {
  const run = (sql: string) => rawExecute(sql, [userId], tx);
  await rawExecute(
    deletionSql.content.retainDirectChats,
    [userId, purgeAt],
    tx
  );
  await run(deletionSql.content.leaveChats);
  await run(deletionSql.content.resetUnread);
  await run(deletionSql.content.redactIncognitoStarter);
  await run(deletionSql.content.endIncognito);
  await run(deletionSql.content.removeIncognitoMessages);
  await run(deletionSql.content.unlinkMedia);
  await run(deletionSql.content.removeLastReactions);
  await run(deletionSql.content.decrementReactions);
  await run(deletionSql.content.removeReactions);
  await run(deletionSql.content.clearReactionCounts);
  await run(deletionSql.content.removeSearchReferences);
  await run(deletionSql.content.removeSearchDocuments);
  await run(deletionSql.content.pruneSearchTerms);
  await run(deletionSql.content.removeCountRequests);
  await run(deletionSql.content.removeSearchGaps);
  await run(deletionSql.content.removeSearchOutbox);
  // Allocate a contiguous change range per conversation for reconnecting clients.
  await run(deletionSql.content.redactMessages);
  await run(deletionSql.content.redactEventActor);
  await run(deletionSql.content.redactEventTarget);
  await run(deletionSql.content.removeKeys);
  // Keep the public key through the DM window so peers can unwrap their own history.
  await run(deletionSql.content.clearPrivateKey);
  await run(deletionSql.content.removeEpochReadability);
  await run(deletionSql.content.removeSearchState);
}

export async function redactAccountContent(
  tx: PrismaTransaction,
  userId: string,
  purgeAt: Date
) {
  const run = (sql: string) => rawExecute(sql, [userId, DELETED_AUTHOR_ID], tx);
  await captureAccountObjects(tx, userId);
  await redactAccountComments(tx, userId);
  await redactConversations(tx, userId, purgeAt);
  await run(deletionSql.content.ensureDeletedAuthor);
  await run(deletionSql.content.removeNotifications);
  await run(deletionSql.content.removeFollows);
  await run(deletionSql.content.transferRooms);
  await run(deletionSql.content.redactRoomMessages);
  await run(deletionSql.content.clearRoomPayloads);
  await run(deletionSql.content.decrementMemberships);
  await run(deletionSql.content.removeMemberships);
  await run(deletionSql.content.removeMentions);
  await run(deletionSql.content.removeTags);
  await run(deletionSql.content.removeStoryShares);
  await run(deletionSql.content.removeEmptyPosts);
  await run(deletionSql.content.redactPostAnchors);
}
