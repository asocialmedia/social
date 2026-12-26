SELECT key,
       (SELECT COUNT(*)::int
        FROM world_votes
        WHERE "storyKey" = key AND value = 1) AS amplifications,
       (SELECT COUNT(*)::int
        FROM world_eddies e
        JOIN users u ON u.id = e."userId"
        WHERE e."storyKey" = key
          AND NOT u.banned
          AND NOT EXISTS (
            SELECT 1 FROM blocks
            WHERE ("blockerId" = $2 AND "blockedId" = u.id)
               OR ("blockedId" = $2 AND "blockerId" = u.id)
          )) AS eddies,
       COALESCE((SELECT value FROM world_votes
                 WHERE "storyKey" = key AND "userId" = $2), 0) AS vote
FROM unnest($1::text[]) AS key
