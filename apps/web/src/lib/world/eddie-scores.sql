SELECT "storyKey" AS key,
       SUM(value)::int AS aura,
       COALESCE(MAX(value) FILTER (WHERE "userId" = $2), 0)::int AS "userVote"
FROM world_votes
WHERE "storyKey" = ANY($1::text[])
GROUP BY "storyKey"
