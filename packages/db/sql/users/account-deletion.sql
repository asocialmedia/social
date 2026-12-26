// query: identity.lockActive
SELECT id FROM users
     WHERE id = $1 AND "accountDeletionAcceptedAt" IS NULL FOR KEY SHARE
// query: identity.removeCommentMedia
DELETE FROM post_media m
     WHERE NOT EXISTS (SELECT 1 FROM message_conversations c WHERE c."avatarMediaId" = m.id)
       AND "commentId" IN (SELECT id FROM comments WHERE "userId" = $1)
// query: identity.removeCommentNotifications
DELETE FROM notifications
     WHERE "commentId" IN (SELECT id FROM comments WHERE "userId" = $1)
// query: identity.redactExternalComments
UPDATE external_comments
     SET content = '', deleted = true, "requestId" = id, "userId" = NULL
     WHERE "userId" = $1
// query: identity.lockClaim
SELECT true AS acquired FROM pg_advisory_xact_lock(hashtextextended($1, 0))
// query: identity.hasReservation
SELECT EXISTS (
      SELECT 1 FROM account_deletion_reservations
      WHERE digest = ANY($1::text[])
        AND "expiresAt" > clock_timestamp() AT TIME ZONE 'UTC'
    ) AS reserved
// query: identity.reserveClaims
INSERT INTO account_deletion_reservations (digest, "expiresAt")
    SELECT digest, $2::timestamptz AT TIME ZONE 'UTC'
    FROM unnest($1::text[]) AS reservation(digest)
    ON CONFLICT (digest) DO UPDATE SET "expiresAt" =
      GREATEST(account_deletion_reservations."expiresAt", EXCLUDED."expiresAt")
// query: request.lockSuccessors
SELECT c.id FROM communities c JOIN community_members m ON m."communityId"=c.id
 JOIN users u ON u.id=m."userId"
 WHERE c."ownerId"=$1 AND m.role='MODERATOR' AND m.status='ACTIVE'
 AND u.username=($2::jsonb ->> c.id) AND NOT u.banned AND u."accountDeletionAcceptedAt" IS NULL AND u.id<>$1
 ORDER BY c.id FOR UPDATE OF c,m,u
// query: request.transferCommunities
WITH transferred AS (
 UPDATE communities c SET "ownerId"=u.id FROM users u WHERE c."ownerId"=$1 AND u.username=($2::jsonb ->> c.id)
 RETURNING c.id,c."ownerId")
 UPDATE community_members m SET role='OWNER' FROM transferred t WHERE m."communityId"=t.id AND m."userId"=t."ownerId"
// query: request.lockUser
SELECT id FROM users WHERE id = $1 OR username IN
 (SELECT value FROM jsonb_each_text($2::jsonb)) ORDER BY id FOR UPDATE
// query: request.clock
SELECT clock_timestamp() AT TIME ZONE 'UTC' AS now
// query: request.removeVerification
DELETE FROM verification WHERE identifier IN
 ($1, 'email-verification-otp-' || $1, 'forget-password-otp-' || $1,
 'sign-in-otp-' || $1, 'change-email-otp-' || $1)
// query: content.transferDenAvatars
UPDATE post_media m SET "userId" = c."ownerId", "uploaderUsername" = NULL, "uploaderDisplayName" = NULL
 FROM message_conversations c WHERE c.type = 'DEN' AND c."avatarMediaId" = m.id
 AND m."userId" = $1 AND c."ownerId" IS DISTINCT FROM $1
// query: content.markMedia
WITH locked AS (SELECT m.id FROM post_media m WHERE m."userId" = $1 OR (m."userId" IS NULL AND (
        m."postId" IN (SELECT id FROM posts WHERE "userId" = $1) OR
        m."commentId" IN (SELECT id FROM comments WHERE "userId" = $1) OR
        m.id IN (SELECT unnest(ARRAY["avatarMediaId","bannerMediaId"]) FROM users WHERE id = $1)
        OR m.id IN (SELECT l."mediaId" FROM message_media_links l
          JOIN messages msg ON msg.id = l."messageId" WHERE msg."senderId" = $1)
      )) ORDER BY m.id FOR UPDATE)
 UPDATE post_media SET status='DELETED', "failureCode"='ACCOUNT_DELETION', "userId"=$1
 WHERE id IN (SELECT id FROM locked)
// query: content.inventoryObjects
WITH owned AS (
      SELECT * FROM post_media WHERE "userId" = $1
    ), derivatives AS (
      DELETE FROM post_media_derivatives WHERE "mediaId" IN (SELECT id FROM owned)
      RETURNING "mediaId", key
    ), exports AS (
      DELETE FROM message_export_jobs WHERE "userId" = $1 OR "conversationId" IN
        (SELECT "conversationId" FROM messages WHERE "senderId" = $1)
      RETURNING "objectKey"
    ), inventory AS (
      SELECT id, unnest(ARRAY[key, "originalKey", "publishedKey", "thumbnailKey", "customThumbnailKey", "captionsKey"]) AS key FROM owned
      UNION ALL SELECT "mediaId", key FROM derivatives
      UNION ALL SELECT NULL, unnest(ARRAY["avatarKey", "bannerKey"]) FROM users WHERE id = $1
      UNION ALL SELECT NULL, "wallpaperKey" FROM message_conversation_members WHERE "userId" = $1
      UNION ALL SELECT NULL, "objectKey" FROM exports
    )
    INSERT INTO account_deletion_objects ("userId", key, "mediaId")
    SELECT $1, key, max(id) FROM inventory WHERE key IS NOT NULL AND key <> '' GROUP BY key
    ON CONFLICT DO NOTHING
// query: content.scrubMedia
UPDATE post_media SET key='', url='', "originalKey"=NULL, "publishedKey"=NULL,
 "thumbnailKey"=NULL, "customThumbnailKey"=NULL, "captionsKey"=NULL, "originalName"=NULL,
 transcript=NULL, "postId"=NULL, "commentId"=NULL, "incognitoSessionId"=NULL, "messageConversationId"=NULL,
 "uploaderUsername"=NULL, "uploaderDisplayName"=NULL, "altText"=NULL, "generatedAltText"=NULL,
 "ocrText"=NULL, "techMetadata"=NULL, semantics=NULL, "blurDataUrl"=NULL, "failureDetail"=NULL
 WHERE "userId"=$1 AND "failureCode"='ACCOUNT_DELETION'
// query: content.removeMedia
DELETE FROM post_media WHERE "userId"=$1 AND "failureCode"='ACCOUNT_DELETION'
// query: content.retainDirectChats
UPDATE message_conversations SET
       "deletedPeerUntil" = LEAST("deletedPeerUntil", $2::timestamptz AT TIME ZONE 'UTC'),
       "pairKey" = NULL, "membershipSeq" = "membershipSeq" + 1, "wallpaperKey" = NULL,
       "createdById" = NULL, name = NULL, description = NULL
     WHERE type = 'DM' AND id IN
       (SELECT "conversationId" FROM message_conversation_members WHERE "userId" = $1)
// query: content.leaveChats
UPDATE message_conversation_members SET "leftAt" = COALESCE("leftAt", now()),
    "wallpaperKey" = NULL, "wallpaperMediaId" = NULL WHERE "userId" = $1
// query: content.resetUnread
UPDATE message_conversation_members SET "unreadCount" = NULL
    WHERE "conversationId" IN (SELECT "conversationId" FROM messages WHERE "senderId" = $1)
// query: content.redactIncognitoStarter
UPDATE message_incognito_sessions SET "startedByName" = 'Deleted account' WHERE "startedById" = $1
// query: content.endIncognito
UPDATE message_incognito_sessions SET "endedAt" = COALESCE("endedAt", now()), "endedByName" = CASE WHEN "endedById" = $1 THEN NULL ELSE "endedByName" END
    WHERE "startedById" = $1 OR "endedById" = $1 OR "conversationId" IN
    (SELECT "conversationId" FROM message_conversation_members WHERE "userId" = $1)
// query: content.removeIncognitoMessages
DELETE FROM message_incognito_messages WHERE "senderId" = $1
// query: content.unlinkMedia
DELETE FROM message_media_links WHERE "messageId" IN
    (SELECT id FROM messages WHERE "senderId" = $1)
// query: content.removeLastReactions
DELETE FROM message_reaction_counts c USING message_reactions r WHERE r."userId"=$1 AND c.count=1 AND c.emoji=r.emoji AND
    (c."messageId"=r."messageId" OR c."incognitoMessageId"=r."incognitoMessageId")
// query: content.decrementReactions
UPDATE message_reaction_counts c SET count=c.count-1 FROM message_reactions r WHERE r."userId"=$1 AND c.count>1 AND c.emoji=r.emoji AND
    (c."messageId"=r."messageId" OR c."incognitoMessageId"=r."incognitoMessageId")
// query: content.removeReactions
DELETE FROM message_reactions WHERE "userId" = $1 OR "messageId" IN
    (SELECT id FROM messages WHERE "senderId" = $1)
// query: content.clearReactionCounts
DELETE FROM message_reaction_counts WHERE "messageId" IN
    (SELECT id FROM messages WHERE "senderId" = $1)
// query: content.removeSearchReferences
DELETE FROM message_search_references WHERE "messageId" IN
    (SELECT id FROM messages WHERE "senderId" = $1)
// query: content.removeSearchDocuments
WITH removed AS (
    DELETE FROM message_search_documents WHERE "messageId" IN
      (SELECT id FROM messages WHERE "senderId" = $1) RETURNING "termIds"
    ), terms AS (SELECT unnest("termIds") AS id FROM removed)
    UPDATE message_search_terms t SET "documentFrequency" = GREATEST(0, "documentFrequency" - d.n)
      FROM (SELECT id, count(*)::int AS n FROM terms GROUP BY id) d WHERE t.id = d.id
// query: content.pruneSearchTerms
DELETE FROM message_search_terms t WHERE "documentFrequency" = 0
    AND "conversationId" IN (SELECT "conversationId" FROM messages WHERE "senderId" = $1)
    AND NOT EXISTS(SELECT 1 FROM message_search_documents WHERE "termIds" @> ARRAY[t.id])
// query: content.removeCountRequests
DELETE FROM message_search_count_requests WHERE "userId" = $1 OR "conversationId" IN
    (SELECT "conversationId" FROM messages WHERE "senderId" = $1)
// query: content.removeSearchGaps
DELETE FROM message_search_gaps WHERE "messageId" IN (SELECT id FROM messages WHERE "senderId" = $1)
// query: content.removeSearchOutbox
DELETE FROM message_search_outbox WHERE "messageId" IN (SELECT id FROM messages WHERE "senderId" = $1)
// query: content.redactMessages
WITH redacted AS (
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
  FROM redacted m JOIN counters c ON c.id = m."conversationId"
// query: content.redactEventActor
UPDATE message_conversation_membership_events SET "actorName" = 'Deleted account' WHERE "actorId" = $1
// query: content.redactEventTarget
UPDATE message_conversation_membership_events SET "targetName" = 'Deleted account' WHERE "targetUserId" = $1
// query: content.removeKeys
DELETE FROM message_conversation_keys WHERE "ownerUserId" = $1
// query: content.clearPrivateKey
UPDATE message_identities SET "encryptedPrivateKey"='',"masterKeyHash"=NULL,salt='' WHERE "userId" = $1
// query: content.removeEpochReadability
DELETE FROM message_search_epoch_readability WHERE "userId" = $1
// query: content.removeSearchState
DELETE FROM message_search_account_state WHERE "userId" = $1
// query: content.ensureDeletedAuthor
INSERT INTO users (id, username, "displayName", banned, "accountDeletionAcceptedAt", "updatedAt")
    SELECT $2, '~deleted', 'Deleted user', true, now(), now()
    WHERE EXISTS (SELECT 1 FROM posts WHERE "userId" = $1)
      OR EXISTS (SELECT 1 FROM community_chat_messages WHERE "senderId" = $1)
    ON CONFLICT (id) DO NOTHING
// query: content.removeNotifications
DELETE FROM notifications WHERE "issuerId" = $1 OR "recipientId" = $1 OR "postId" IN
    (SELECT id FROM posts WHERE "userId" = $1)
// query: content.removeFollows
DELETE FROM follows WHERE "followerId" = $1 OR "followingId" = $1
// query: content.transferRooms
UPDATE community_chat_rooms r SET "creatorId" = c."ownerId" FROM communities c
    WHERE r."communityId" = c.id AND r."creatorId" = $1
// query: content.redactRoomMessages
WITH targets AS (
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
  SELECT gen_random_uuid()::text,"roomId","changeSequence",'message.deleted',id,jsonb_build_object('messageId',id) FROM redacted
// query: content.clearRoomPayloads
UPDATE community_chat_outbox SET payload=NULL WHERE strpos(payload::text,$1)>0
// query: content.decrementMemberships
UPDATE communities SET "activeMemberCount" = GREATEST(0, "activeMemberCount" - 1)
    WHERE id IN (SELECT "communityId" FROM community_members WHERE "userId" = $1 AND status = 'ACTIVE')
// query: content.removeMemberships
DELETE FROM community_members WHERE "userId" = $1
// query: content.removeMentions
DELETE FROM mentions WHERE "userId" = $1 OR "postId" IN (SELECT id FROM posts WHERE "userId" = $1)
// query: content.removeTags
DELETE FROM "_PostToTag" WHERE "A" IN (SELECT id FROM posts WHERE "userId" = $1)
// query: content.removeStoryShares
DELETE FROM hn_story_shares WHERE "postId" IN (SELECT id FROM posts WHERE "userId"=$1)
// query: content.removeEmptyPosts
DELETE FROM posts p WHERE p."userId" = $1
    AND NOT EXISTS(SELECT 1 FROM comments WHERE "postId" = p.id)
    AND NOT EXISTS(SELECT 1 FROM posts WHERE "parentPostId" = p.id)
// query: content.redactPostAnchors
UPDATE posts SET "userId" = $2, content = 'This account was deleted.', embeds = NULL,
    embedding = NULL, "embeddingModel" = NULL, "embeddingFingerprint" = NULL, "semanticTags" = NULL,
    "externalParentId" = NULL, "isGust" = false, aura = 0, "trendingScore" = 0
    WHERE "userId" = $1
// query: purge.sharedKey
SELECT EXISTS(
 SELECT 1 FROM post_media WHERE $1 IN (key,"originalKey","publishedKey","thumbnailKey","customThumbnailKey","captionsKey")
 UNION ALL SELECT 1 FROM post_media_derivatives WHERE key=$1
 UNION ALL SELECT 1 FROM users WHERE $1 IN ("avatarKey","bannerKey")
 UNION ALL SELECT 1 FROM communities WHERE $1 IN ("avatarKey","bannerKey")
 UNION ALL SELECT 1 FROM message_conversations WHERE "wallpaperKey"=$1
 UNION ALL SELECT 1 FROM message_conversation_members WHERE "wallpaperKey"=$1
 UNION ALL SELECT 1 FROM message_export_jobs WHERE "objectKey"=$1
 ) AS used
// query: purge.lockRequest
SELECT "purgeAt","purgeAt" <= clock_timestamp() AT TIME ZONE 'UTC' AS due
 FROM account_deletion_requests r JOIN users u ON u.id=r."userId"
 WHERE r."userId"=$1 AND u."accountDeletionAcceptedAt" IS NOT NULL FOR UPDATE
// query: purge.resumeObjects
UPDATE account_deletion_requests SET "nextAttemptAt"=clock_timestamp() AT TIME ZONE 'UTC' WHERE "userId"=$1
// query: purge.awaitDeadline
UPDATE account_deletion_requests SET "nextAttemptAt"="purgeAt" WHERE "userId"=$1
// query: purge.forgetActor
UPDATE message_conversation_membership_events SET "actorId"=NULL WHERE "actorId"=$1
// query: purge.forgetTarget
UPDATE message_conversation_membership_events SET "targetUserId"=NULL WHERE "targetUserId"=$1
// query: purge.removeChangeAudience
UPDATE message_conversation_changes SET "audienceUserIds"=array_remove("audienceUserIds",$1) WHERE $1=ANY("audienceUserIds")
// query: purge.removeSearchAudience
UPDATE message_search_outbox SET "audienceUserIds"=array_remove("audienceUserIds",$1) WHERE $1=ANY("audienceUserIds")
// query: purge.removeViewConfirmations
DELETE FROM view_abuse_confirmations WHERE "userId"=$1 OR "moderatorId"=$1
// query: purge.forgetModerator
UPDATE view_aura_reversals SET "moderatorId"='sys-deleted' WHERE "moderatorId"=$1
// query: purge.forgetAuraTarget
UPDATE aura_logs SET "targetUserId"=NULL WHERE "targetUserId"=$1
// query: purge.removeChatAudit
DELETE FROM community_chat_audit WHERE "targetId"=$1 OR strpos(details::text,$1)>0
// query: purge.removeEmptyChats
DELETE FROM message_conversations c WHERE type='DM' AND "deletedPeerUntil" IS NOT NULL AND EXISTS(SELECT 1 FROM message_conversation_members WHERE "conversationId"=c.id AND "userId"=$1) AND NOT EXISTS(SELECT 1 FROM message_conversation_members WHERE "conversationId"=c.id AND "userId"<>$1)
// query: purge.confirmCompletion
INSERT INTO account_deletion_reservations (digest, "expiresAt")
SELECT 'complete:' || "receiptDigest", (clock_timestamp() AT TIME ZONE 'UTC') + interval '30 days'
FROM account_deletion_requests WHERE "userId"=$1 AND "receiptDigest" IS NOT NULL
// query: purge.progress
SELECT r."purgeAt", r."acceptedAt",
       r."purgeAt" <= clock_timestamp() AT TIME ZONE 'UTC' AS due,
       EXISTS (SELECT 1 FROM account_deletion_objects o WHERE o."userId"=r."userId") AS pending
FROM account_deletion_requests r WHERE r."receiptDigest"=$1
// query: purge.expireClaims
DELETE FROM account_deletion_reservations WHERE "expiresAt"<=clock_timestamp() AT TIME ZONE 'UTC'
// query: purge.leaseRequests
UPDATE account_deletion_requests SET "nextAttemptAt"=(clock_timestamp() AT TIME ZONE 'UTC')+interval '5 minutes'
 WHERE "userId" IN (SELECT "userId" FROM account_deletion_requests WHERE "nextAttemptAt"<=clock_timestamp() AT TIME ZONE 'UTC'
 ORDER BY "nextAttemptAt" LIMIT 5 FOR UPDATE SKIP LOCKED) RETURNING "userId"
