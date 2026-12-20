SELECT
  source,
  mode,
  reason,
  COUNT(*) AS samples,
  ROUND(AVG(value), 2) AS avg_age_ms,
  ROUND(MAX(value), 2) AS max_age_ms
FROM "asm_web_metrics"
WHERE name IN ('asm.feed.newest_served_age', 'asm.feed.served_post_age')
GROUP BY source, mode, reason
ORDER BY source ASC, mode ASC, max_age_ms DESC
LIMIT 100
