SELECT queryid,
       calls,
       generic_plan_calls,
       custom_plan_calls,
       round(total_exec_time::numeric, 2) AS total_ms,
       round(mean_exec_time::numeric, 2) AS mean_ms,
       shared_blks_read,
       temp_blks_written
FROM pg_stat_statements
WHERE dbid = (SELECT oid FROM pg_database WHERE datname = current_database())
  AND toplevel
  AND queryid IS NOT NULL
  AND calls > 0
ORDER BY total_exec_time DESC, queryid
LIMIT 30;
