SELECT
  MAX(_timestamp) AS _timestamp,
  classificationSource,
  model,
  COUNT(*) AS classifications,
  SUM(COALESCE(inputTokens, 0)) AS total_input_tokens,
  ROUND(SUM(COALESCE(neurons, 0)), 4) AS total_neurons
FROM "asm_media_logs"
WHERE body = 'media classification usage'
GROUP BY classificationSource, model
ORDER BY classifications DESC
LIMIT 50
