SELECT pg_cancel_backend(waiting.pid) AS cancelled
  FROM pg_locks AS waiting
  JOIN pg_stat_activity AS activity ON activity.pid = waiting.pid
 WHERE waiting.relation = 'public.message_hidden'::regclass
   AND NOT waiting.granted
   AND pg_backend_pid() = ANY(pg_blocking_pids(waiting.pid))
   AND activity.query LIKE '%WITH requested AS%'
