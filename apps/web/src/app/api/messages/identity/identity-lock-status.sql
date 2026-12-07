SELECT EXISTS (
  SELECT 1 FROM pg_stat_activity
  WHERE wait_event = 'transactionid' AND query ILIKE '%INSERT%message_identities%'
) AS waiting
