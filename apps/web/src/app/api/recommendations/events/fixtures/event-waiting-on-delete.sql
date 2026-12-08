SELECT EXISTS (
  SELECT 1 FROM pg_locks AS waiting
   WHERE waiting.locktype = 'transactionid'
     AND NOT waiting.granted
     AND pg_backend_pid() = ANY(pg_blocking_pids(waiting.pid))
) AS blocked
