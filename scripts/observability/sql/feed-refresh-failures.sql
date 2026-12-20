SELECT
  MAX(_timestamp) AS _timestamp,
  source,
  COUNT(*) AS failure_count,
  MAX(error) AS sample_error
FROM "asm_web_logs"
WHERE severity = 'WARN'
  AND body = 'Recommendation source unavailable; retaining independent source results'
GROUP BY source
ORDER BY failure_count DESC
LIMIT 50
