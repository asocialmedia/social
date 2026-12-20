SELECT
  surface,
  stage,
  request_kind,
  COUNT(*) AS samples,
  ROUND(AVG(value), 2) AS avg_ms,
  ROUND(MAX(value), 2) AS max_ms
FROM "asm_web_metrics"
WHERE name = 'asm.feed.stage.duration'
GROUP BY surface, stage, request_kind
ORDER BY surface ASC, avg_ms DESC
LIMIT 100
