// query: extracted.statement1
SELECT "messageId", emoji, count(*)::integer AS count, bool_or("userId" = $2) AS reacted
       FROM public.community_chat_reactions WHERE "messageId" = ANY($1::text[])
       GROUP BY "messageId", emoji ORDER BY count DESC, emoji ASC
// query: extracted.statement2
SELECT id FROM public.post_media WHERE id=$1 FOR UPDATE
// query: extracted.statement3
SELECT count(DISTINCT emoji)::integer AS count FROM public.community_chat_reactions WHERE "messageId" = $1
// query: extracted.unreadChannels
SELECT room.id
FROM public.community_chat_rooms room
LEFT JOIN public.community_chat_read_states state
  ON state."roomId" = room.id AND state."userId" = $2
WHERE room.id = ANY($1::text[])
  AND NOT room.archived
  AND room."nextSequence" > COALESCE(state."readSequence", 0)
  AND EXISTS (
    SELECT 1 FROM public.community_chat_messages message
    WHERE message."roomId" = room.id
      AND message.sequence > COALESCE(state."readSequence", 0)
      AND message."senderId" <> $2 AND message."deletedAt" IS NULL
      AND NOT EXISTS (
        SELECT 1 FROM public.blocks edge
        WHERE (edge."blockerId" = $2 AND edge."blockedId" = message."senderId")
           OR (edge."blockedId" = $2 AND edge."blockerId" = message."senderId")
      )
  )
