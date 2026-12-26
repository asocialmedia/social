BEGIN;
SET LOCAL search_path = pg_catalog;
CREATE ROLE asm_auth_runtime NOLOGIN;
CREATE ROLE asm_message_index NOLOGIN;
CREATE ROLE asm_backup_reader NOLOGIN;
CREATE ROLE asm_media_metrics NOLOGIN;
GRANT USAGE ON SCHEMA public TO asm_auth_runtime, asm_message_index, asm_backup_reader, asm_media_metrics;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.users, public.accounts, public.sessions,
 public.passkey, public."twoFactor", public.verification, public.password_reset_tokens,
 public.jwks, public.username_aliases TO asm_auth_runtime;
GRANT SELECT ON public.account_deletion_requests, public.account_deletion_reservations TO asm_auth_runtime;
GRANT SELECT ON public.message_identities, public.message_conversations, public.message_conversation_keys,
 public.message_conversation_members, public.message_conversation_membership_events, public.messages,
 public.message_hidden, public.message_incognito_sessions, public.message_incognito_messages TO asm_message_index;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.message_search_outbox, public.message_search_terms,
 public.message_search_documents, public.message_search_references, public.message_search_coverage,
 public.message_search_gaps, public.message_search_account_state, public.message_search_epoch_readability,
 public.message_search_count_requests TO asm_message_index;
GRANT SELECT ("eventType", "durationMs", "createdAt") ON public.recommendation_events TO asm_media_metrics;
GRANT USAGE ON SCHEMA prisma TO asm_backup_reader;
GRANT USAGE ON SCHEMA prisma TO asm_auth_runtime, asm_message_index, asm_media_metrics;
GRANT SELECT ON prisma.signatures TO asm_auth_runtime, asm_message_index, asm_media_metrics;
GRANT SELECT ON ALL TABLES IN SCHEMA prisma TO asm_backup_reader;
GRANT SELECT ON ALL SEQUENCES IN SCHEMA prisma TO asm_backup_reader;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO asm_backup_reader;
GRANT SELECT ON ALL SEQUENCES IN SCHEMA public TO asm_backup_reader;
COMMIT;
