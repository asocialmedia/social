SELECT surface, stage, request_kind,
  SUM(samples) AS samples,
  ROUND(SUM(elapsed) / NULLIF(SUM(samples), 0), 2) AS avg_ms
FROM (
  SELECT surface, stage, request_kind, MAX(value) - CASE WHEN CAST(start_time AS BIGINT) >= (MAX(MAX(_timestamp)) OVER () - $__range_ms * 1000) * 1000 THEN 0 ELSE MIN(value) END AS samples, 0 AS elapsed
  FROM "asm_feed_stage_duration_count"
  GROUP BY surface, stage, request_kind, __hash__, start_time
  UNION ALL
  SELECT surface, stage, request_kind, 0 AS samples, MAX(value) - CASE WHEN CAST(start_time AS BIGINT) >= (MAX(MAX(_timestamp)) OVER () - $__range_ms * 1000) * 1000 THEN 0 ELSE MIN(value) END AS elapsed
  FROM "asm_feed_stage_duration_sum"
  GROUP BY surface, stage, request_kind, __hash__, start_time
) AS deltas
GROUP BY surface, stage, request_kind
HAVING SUM(samples) > 0
ORDER BY avg_ms DESC
LIMIT 100
