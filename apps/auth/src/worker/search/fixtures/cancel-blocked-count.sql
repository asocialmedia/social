SELECT pg_cancel_backend(waiting.pid) AS cancelled
  FROM pg_locks AS waiting
 WHERE waiting.relation = 'public.message_search_terms'::regclass
   AND NOT waiting.granted
   AND pg_backend_pid() = ANY(pg_blocking_pids(waiting.pid))
