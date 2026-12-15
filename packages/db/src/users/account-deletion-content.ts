import { rawExecute } from "../messages/infrastructure/raw-sql";
import type { PrismaTransaction } from "../prisma";
import { redactAccountComments } from "./account-deletion";

// A single non-login author for surviving shared structures. No former user ID
// or previous account metadata is attached to this row.
export const DELETED_AUTHOR_ID = "sys-deleted";

export async function captureAccountObjects(
  tx: PrismaTransaction,
  userId: string
) {
  await rawExecute(
    `WITH owned AS (
      SELECT m.* FROM post_media m
      WHERE m."userId" = $1 OR (m."userId" IS NULL AND (
        m."postId" IN (SELECT id FROM posts WHERE "userId" = $1) OR
        m."commentId" IN (SELECT id FROM comments WHERE "userId" = $1) OR
        m.id IN (SELECT unnest(ARRAY["avatarMediaId","bannerMediaId"]) FROM users WHERE id = $1)
        OR m.id IN (SELECT l."mediaId" FROM message_media_links l
          JOIN messages msg ON msg.id = l."messageId" WHERE msg."senderId" = $1)
      ))
    ), inventory AS (
      SELECT id, unnest(ARRAY[key, "originalKey", "publishedKey", "thumbnailKey", "customThumbnailKey", "captionsKey"]) AS key FROM owned
      UNION ALL SELECT "mediaId", key FROM post_media_derivatives WHERE "mediaId" IN (SELECT id FROM owned)
      UNION ALL SELECT NULL, unnest(ARRAY["avatarKey", "bannerKey"]) FROM users WHERE id = $1
      UNION ALL SELECT NULL, "wallpaperKey" FROM message_conversation_members WHERE "userId" = $1
      UNION ALL SELECT NULL, "objectKey" FROM message_export_jobs WHERE "userId" = $1
        OR "conversationId" IN (SELECT "conversationId" FROM messages WHERE "senderId" = $1)
    )
    INSERT INTO account_deletion_objects ("userId", key, "mediaId")
    SELECT $1, key, max(id) FROM inventory WHERE key IS NOT NULL AND key <> '' GROUP BY key
    ON CONFLICT DO NOTHING`,
    [userId],
    tx
  );
  await rawExecute(
    `DELETE FROM post_media WHERE "userId" = $1 OR ("userId" IS NULL AND id IN
       (SELECT "mediaId" FROM account_deletion_objects WHERE "userId" = $1))`,
    [userId],
    tx
  );
  await rawExecute(
    `DELETE FROM message_export_jobs WHERE "userId" = $1 OR "conversationId" IN
      (SELECT "conversationId" FROM messages WHERE "senderId" = $1)`,
    [userId],
    tx
  );
}

async function redactConversations(
  tx: PrismaTransaction,
  userId: string,
  purgeAt: Date
) {
  const run = (sql: string) => rawExecute(sql, [userId], tx);
  await rawExecute(
    `UPDATE message_conversations SET
       "deletedPeerUntil" = LEAST("deletedPeerUntil", $2::timestamptz AT TIME ZONE 'UTC'),
       "pairKey" = NULL, "membershipSeq" = "membershipSeq" + 1, "wallpaperKey" = NULL,
       "createdById" = NULL, name = NULL, description = NULL
     WHERE type = 'DM' AND id IN
       (SELECT "conversationId" FROM message_conversation_members WHERE "userId" = $1)`,
    [userId, purgeAt],
    tx
  );
  await run(`UPDATE message_conversation_members SET "leftAt" = COALESCE("leftAt", now()),
    "wallpaperKey" = NULL, "wallpaperMediaId" = NULL WHERE "userId" = $1`);
  await run(`UPDATE message_conversation_members SET "unreadCount" = NULL
    WHERE "conversationId" IN (SELECT "conversationId" FROM messages WHERE "senderId" = $1)`);
  await run(
    `UPDATE message_incognito_sessions SET "startedByName" = 'Deleted account' WHERE "startedById" = $1`
  );
  await run(`UPDATE message_incognito_sessions SET "endedAt" = COALESCE("endedAt", now()), "endedByName" = NULL
    WHERE "startedById" = $1 OR "endedById" = $1 OR "conversationId" IN
    (SELECT "conversationId" FROM message_conversation_members WHERE "userId" = $1)`);
  await run(`DELETE FROM message_incognito_messages WHERE "senderId" = $1`);
  await run(`DELETE FROM message_media_links WHERE "messageId" IN
    (SELECT id FROM messages WHERE "senderId" = $1)`);
  await run(`DELETE FROM message_reaction_counts c USING message_reactions r WHERE r."userId"=$1 AND c.count=1 AND c.emoji=r.emoji AND
    (c."messageId"=r."messageId" OR c."incognitoMessageId"=r."incognitoMessageId")`);
  await run(`UPDATE message_reaction_counts c SET count=c.count-1 FROM message_reactions r WHERE r."userId"=$1 AND c.count>1 AND c.emoji=r.emoji AND
    (c."messageId"=r."messageId" OR c."incognitoMessageId"=r."incognitoMessageId")`);
  await run(`DELETE FROM message_reactions WHERE "userId" = $1 OR "messageId" IN
    (SELECT id FROM messages WHERE "senderId" = $1)`);
  await run(`DELETE FROM message_reaction_counts WHERE "messageId" IN
    (SELECT id FROM messages WHERE "senderId" = $1)`);
  await run(`DELETE FROM message_search_references WHERE "messageId" IN
    (SELECT id FROM messages WHERE "senderId" = $1)`);
  await run(`WITH removed AS (
    DELETE FROM message_search_documents WHERE "messageId" IN
      (SELECT id FROM messages WHERE "senderId" = $1) RETURNING "termIds"
    ), terms AS (SELECT unnest("termIds") AS id FROM removed)
    UPDATE message_search_terms t SET "documentFrequency" = GREATEST(0, "documentFrequency" - d.n)
      FROM (SELECT id, count(*)::int AS n FROM terms GROUP BY id) d WHERE t.id = d.id`);
  await run(`DELETE FROM message_search_terms t WHERE "documentFrequency" = 0
    AND "conversationId" IN (SELECT "conversationId" FROM messages WHERE "senderId" = $1)
    AND NOT EXISTS(SELECT 1 FROM message_search_documents WHERE "termIds" @> ARRAY[t.id])`);
  await run(`DELETE FROM message_search_count_requests WHERE "userId" = $1 OR "conversationId" IN
    (SELECT "conversationId" FROM messages WHERE "senderId" = $1)`);
  await run(
    `DELETE FROM message_search_gaps WHERE "messageId" IN (SELECT id FROM messages WHERE "senderId" = $1)`
  );
  await run(
    `DELETE FROM message_search_outbox WHERE "messageId" IN (SELECT id FROM messages WHERE "senderId" = $1)`
  );
  // Allocate a contiguous change range per conversation for reconnecting clients.
  await run(`WITH redacted AS (
    UPDATE messages SET ciphertext = '', iv = '', "deletedAt" = COALESCE("deletedAt", now()),
      revision = revision + 1, "editedAt" = NULL
    WHERE "senderId" = $1 AND ("deletedAt" IS NULL OR ciphertext <> '' OR iv <> '')
    RETURNING id, revision, "conversationId"
  ), counters AS (
    UPDATE message_conversations c SET "changeSeq" = c."changeSeq" + counts.n
    FROM (SELECT "conversationId", count(*)::int AS n FROM redacted GROUP BY "conversationId") counts
    WHERE c.id = counts."conversationId" RETURNING c.id, c."changeSeq"
  )
  INSERT INTO message_conversation_changes
    (id, "conversationId", sequence, "messageId", revision, kind, "audienceUserIds")
  SELECT gen_random_uuid()::text, c.id, c."changeSeq" + 1 - row_number() OVER (PARTITION BY c.id ORDER BY m.id),
    m.id, m.revision, 'message.deleted', ARRAY(SELECT "userId" FROM message_conversation_members
    WHERE "conversationId" = c.id AND "userId" <> $1 AND "leftAt" IS NULL)
  FROM redacted m JOIN counters c ON c.id = m."conversationId"`);
  await run(
    `UPDATE message_conversation_membership_events SET "actorName" = 'Deleted account' WHERE "actorId" = $1`
  );
  await run(
    `UPDATE message_conversation_membership_events SET "targetName" = 'Deleted account' WHERE "targetUserId" = $1`
  );
  await run(`DELETE FROM message_conversation_keys WHERE "ownerUserId" = $1`);
  // Keep the public key through the DM window so peers can unwrap their own history.
  await run(
    `UPDATE message_identities SET "encryptedPrivateKey"='',"masterKeyHash"=NULL,salt='' WHERE "userId" = $1`
  );
  await run(`DELETE FROM message_search_epoch_readability WHERE "userId" = $1`);
  await run(`DELETE FROM message_search_account_state WHERE "userId" = $1`);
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
  await run(`INSERT INTO users (id, username, "displayName", banned, "accountDeletionAcceptedAt", "updatedAt")
    SELECT $2, '~deleted', 'Deleted user', true, now(), now()
    WHERE EXISTS (SELECT 1 FROM posts WHERE "userId" = $1)
      OR EXISTS (SELECT 1 FROM community_chat_messages WHERE "senderId" = $1)
    ON CONFLICT (id) DO NOTHING`);
  await run(`DELETE FROM notifications WHERE "issuerId" = $1 OR "recipientId" = $1 OR "postId" IN
    (SELECT id FROM posts WHERE "userId" = $1)`);
  await run(
    `DELETE FROM follows WHERE "followerId" = $1 OR "followingId" = $1`
  );
  await run(`UPDATE community_chat_rooms r SET "creatorId" = c."ownerId" FROM communities c
    WHERE r."communityId" = c.id AND r."creatorId" = $1`);
  await run(`WITH targets AS (
    SELECT id,"roomId",row_number() OVER (PARTITION BY "roomId" ORDER BY id) AS offset_no
    FROM community_chat_messages WHERE "senderId"=$1
  ), rooms AS (
    UPDATE community_chat_rooms r SET "changeSequence"=r."changeSequence"+counts.n
    FROM (SELECT "roomId",count(*) AS n FROM targets GROUP BY "roomId") counts
    WHERE r.id=counts."roomId" RETURNING r.id,r."changeSequence"
  ), redacted AS (
    UPDATE community_chat_messages m SET "senderId"=$2,payload='{}',"clientId"=NULL,
      "deletedAt"=COALESCE(m."deletedAt",now()),revision=m.revision+1,"changeSequence"=r."changeSequence"-t.offset_no+1
    FROM targets t JOIN rooms r ON r.id=t."roomId" WHERE m.id=t.id
    RETURNING m.id,m."roomId",m."changeSequence"
  ) INSERT INTO community_chat_outbox (id,"roomId",sequence,kind,"messageId",payload)
  SELECT gen_random_uuid()::text,"roomId","changeSequence",'message.deleted',id,jsonb_build_object('messageId',id) FROM redacted`);
  await run(
    `UPDATE community_chat_outbox SET payload=NULL WHERE strpos(payload::text,$1)>0`
  );
  await run(`UPDATE communities SET "activeMemberCount" = GREATEST(0, "activeMemberCount" - 1)
    WHERE id IN (SELECT "communityId" FROM community_members WHERE "userId" = $1 AND status = 'ACTIVE')`);
  await run(`DELETE FROM community_members WHERE "userId" = $1`);
  await run(
    `DELETE FROM mentions WHERE "userId" = $1 OR "postId" IN (SELECT id FROM posts WHERE "userId" = $1)`
  );
  await run(
    `DELETE FROM "_PostToTag" WHERE "A" IN (SELECT id FROM posts WHERE "userId" = $1)`
  );
  await run(
    `DELETE FROM hn_story_shares WHERE "postId" IN (SELECT id FROM posts WHERE "userId"=$1)`
  );
  await run(`DELETE FROM posts p WHERE p."userId" = $1
    AND NOT EXISTS(SELECT 1 FROM comments WHERE "postId" = p.id)
    AND NOT EXISTS(SELECT 1 FROM posts WHERE "parentPostId" = p.id)`);
  await run(`UPDATE posts SET "userId" = $2, content = 'This account was deleted.', embeds = NULL,
    embedding = NULL, "embeddingModel" = NULL, "embeddingFingerprint" = NULL, "semanticTags" = NULL,
    "externalParentId" = NULL, "isGust" = false, aura = 0, "trendingScore" = 0
    WHERE "userId" = $1`);
}
