DO $$
BEGIN
 IF has_table_privilege('asm_auth_runtime','public.message_identities','SELECT')
 OR has_table_privilege('asm_auth_runtime','public.messages','SELECT')
 OR has_table_privilege('asm_message_index','public.accounts','SELECT')
 OR has_table_privilege('asm_message_index','public.sessions','SELECT')
 OR has_table_privilege('asm_message_index','public.messages','UPDATE')
 OR has_table_privilege('asm_backup_reader','public.users','DELETE')
 OR has_table_privilege('asm_media_metrics','public.message_identities','SELECT')
 OR has_table_privilege('asm_media_metrics','public.recommendation_events','SELECT')
 OR NOT has_column_privilege('asm_media_metrics','public.recommendation_events','eventType','SELECT')
 OR NOT has_table_privilege('asm_auth_runtime','public.accounts','UPDATE')
 OR NOT has_table_privilege('asm_message_index','public.message_search_terms','INSERT')
 THEN RAISE EXCEPTION 'Unexpected service privileges';
 END IF;
END $$;
