import {
  and,
  communityVisibilityWhere,
  consumeRateLimit,
  postViewsCache,
  prisma,
  recordQualifiedPostView,
} from "@asm/db";
import { createLogger } from "@asm/logger";

import { explicitContentEnabled } from "./explicit-content-enabled";

const logger = createLogger({ serviceName: "post-views" });

export async function recordPostViews(postIds: string[], userId: string) {
  const rateLimit = await consumeRateLimit({
    bucket: "views-batch",
    identifier: userId,
    limit: 60,
    windowSeconds: 60,
  });
  if (!rateLimit.allowed) {
    return { allowed: false as const, retryAfter: rateLimit.retryAfterSeconds };
  }

  const visibility = communityVisibilityWhere(userId);
  const showExplicitContent = await explicitContentEnabled(userId);
  const posts = await prisma.orm.public.Posts.select(
    "id",
    "userId",
    "viewCount"
  )
    .where((post) =>
      and(
        post.id.in(postIds),
        post.moderated.eq(false),
        visibility(post),
        ...(showExplicitContent ? [] : [post.explicitContent.eq(false)])
      )
    )
    .all();

  const pending = await postViewsCache.getMultipleViews(
    posts.map((post) => post.id)
  );
  const counts = new Map<string, { viewCount: number }>();
  const outcomes: Record<string, string> = Object.create(null);
  for (let offset = 0; offset < posts.length; offset += 5) {
    // oxlint-disable-next-line no-await-in-loop -- bound database concurrency for a large scrolling batch.
    const results = await Promise.all(
      posts.slice(offset, offset + 5).map(async ({ id }) => {
        const result = await recordQualifiedPostView(id, userId);
        return { ...result, id };
      })
    );
    for (const result of results) {
      counts.set(result.id, {
        viewCount: result.viewCount + (pending[result.id] ?? 0),
      });
      outcomes[result.id] = result.outcome;
    }
  }
  logger.info(
    {
      outcomes: JSON.stringify(outcomes),
      unavailable: postIds.length - posts.length,
    },
    "post view batch processed"
  );
  return { allowed: true as const, counts };
}
