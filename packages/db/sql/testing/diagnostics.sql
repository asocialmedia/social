// query: rawRuntime.selectBindings
SELECT $3::int AS count, $4::boolean AS enabled, $5::jsonb AS payload,
              $1::timestamp AS stamp, $2::timestamp AS "missingStamp",
              to_jsonb($6::int[]) AS ids, to_jsonb($7::text[]) AS labels, $3::int AS repeated
// query: rawRuntime.insertUser
INSERT INTO public.users (id, email, username, "displayName") VALUES ($1, $2, $1, $1)
// query: rawRuntime.updateUser
UPDATE public.users SET "displayName" = $2 WHERE id = $1
// query: rawRuntime.lockUser
SELECT "displayName" FROM public.users WHERE id = $1 FOR SHARE
// query: rawRuntime.setIsolation
SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY
// query: rawRuntime.selectSettings
SELECT current_setting('transaction_isolation') AS isolation,
                current_setting('transaction_read_only') AS "readOnly"
// query: notifications.selectWholeRow
SELECT to_jsonb(notifications) AS row FROM notifications WHERE id = $1
// query: readSequence.advanceSequence
UPDATE public.message_conversations
            SET "changeSeq" = "changeSeq" + 1
          WHERE id = $1
          RETURNING "changeSeq"
// query: readSequence.incrementUnread
UPDATE public.message_conversation_members
            SET "unreadCount" = "unreadCount" + 1
          WHERE "conversationId" = $1
            AND "userId" = $2
            AND "leftAt" IS NULL
            AND "mutedAt" IS NULL
            AND "unreadCount" IS NOT NULL
