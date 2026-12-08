SELECT
  COALESCE(SUM(calls) FILTER (WHERE query LIKE '%"messages"%'), 0)::int AS messages,
  COALESCE(SUM(calls) FILTER (
    WHERE query LIKE '%"messages"%' AND query ILIKE '%GROUP BY%'
  ), 0)::int AS grouped,
  COALESCE(SUM(calls), 0)::int AS total
FROM pg_stat_statements
WHERE dbid = (SELECT oid FROM pg_database WHERE datname = current_database())
  AND query ILIKE 'SELECT %'
  AND query NOT LIKE '%pg_stat_statements%'
