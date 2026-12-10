// query: legacyViewCounts.increment
UPDATE "posts" SET "viewCount" = "viewCount" + $1::int WHERE id = $2
