SELECT source, mode, reason,
  SUM(samples) AS samples,
  ROUND(SUM(elapsed) / NULLIF(SUM(samples), 0), 2) AS avg_age_ms
FROM (
  SELECT source, mode, reason, MAX(value) - CASE WHEN CAST(start_time AS BIGINT) >= (MAX(MAX(_timestamp)) OVER () - $__range_ms * 1000) * 1000 THEN 0 ELSE MIN(value) END AS samples, 0 AS elapsed
  FROM "asm_feed_newest_served_age_count"
  GROUP BY source, mode, reason, __hash__, start_time
  UNION ALL
  SELECT source, mode, reason, 0 AS samples, MAX(value) - CASE WHEN CAST(start_time AS BIGINT) >= (MAX(MAX(_timestamp)) OVER () - $__range_ms * 1000) * 1000 THEN 0 ELSE MIN(value) END AS elapsed
  FROM "asm_feed_newest_served_age_sum"
  GROUP BY source, mode, reason, __hash__, start_time
) AS deltas
GROUP BY source, mode, reason
HAVING SUM(samples) > 0
ORDER BY avg_age_ms DESC
LIMIT 100
