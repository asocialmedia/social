WITH heads AS (
  SELECT mode, content, refresh, expanded_window,
    CAST(safe AS BIGINT) AS pool,
    CAST(delivered AS BIGINT) AS slots,
    CAST(head_repeated AS BIGINT) AS repeats
  FROM asm_web_logs
  WHERE event = 'feed.discovery.coverage'
), measured AS (
  SELECT mode, content, refresh, expanded_window, pool, slots, repeats,
    CASE WHEN pool >= slots AND slots >= repeats AND repeats >= 0 THEN 1 ELSE 0 END AS valid
  FROM heads
)
SELECT mode, content, refresh, expanded_window,
  COUNT(*) AS heads,
  SUM(1 - valid) AS invalid_heads,
  SUM(CASE WHEN valid = 1 AND slots = 0 THEN 1 ELSE 0 END) AS empty_heads,
  SUM(CASE WHEN valid = 1 AND slots > 0 AND pool = slots THEN 1 ELSE 0 END) AS exhausted_heads,
  SUM(CASE WHEN valid = 1 THEN slots END) AS delivered_slots,
  SUM(CASE WHEN valid = 1 THEN repeats END) AS repeated_slots,
  SUM(CASE
    WHEN valid = 0 THEN NULL
    WHEN repeats > pool - slots THEN repeats - (pool - slots)
    ELSE 0
  END) AS minimum_repeated_slots
FROM measured
GROUP BY mode, content, refresh, expanded_window
ORDER BY mode, content, refresh, expanded_window
