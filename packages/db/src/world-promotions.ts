import { z } from "zod";

import { promotionCard, promotionDecisionKey } from "./promotion-policy";
import type { PromotionCandidate } from "./promotion-policy";
import { cacheRedis } from "./redis";

// World refreshers hold only public articles. Project the exact revision that
// feed delivery will check and leave classifier credentials on media workers.
const article = z.object({
  id: z.string().startsWith("world:").max(160),
  userId: z.string().startsWith("world:").max(96),
  content: z.string().max(8192),
  externalLink: z.object({
    url: z.string().max(4096),
    title: z.string().max(1024),
    thumbnailUrl: z.string().max(4096).optional(),
  }),
});

const queue = "promotion:v2:world";
export async function enqueueWorldPromotions(
  posts: readonly PromotionCandidate[]
) {
  const candidates = posts.slice(0, 128).flatMap((post) => {
    const parsed = article.safeParse(post);
    return parsed.success && promotionCard(parsed.data) ? [parsed.data] : [];
  });
  if (!candidates.length) {
    return;
  }
  const keys = candidates.map(promotionDecisionKey);
  const known = await cacheRedis.mget(...keys);
  const batch = cacheRedis.pipeline();
  const now = Date.now();
  for (const [index, post] of candidates.entries()) {
    if (known[index]) {
      continue;
    }
    const payload = JSON.stringify(post);
    if (Buffer.byteLength(payload) > 8192) {
      continue;
    }
    batch.zadd(queue, "NX", now, payload);
  }
  await batch.zremrangebyrank(queue, 0, -1025).expire(queue, 3600).exec();
}

// A crash makes the batch available again. Never acknowledge a newer lease.
const claim = `
local jobs=redis.call("zrangebyscore",KEYS[1],"-inf",ARGV[1],"LIMIT",0,16)
for _,job in ipairs(jobs) do redis.call("zadd",KEYS[1],ARGV[2],job) end
return jobs`;

export async function claimWorldPromotions() {
  const now = Date.now();
  const lease = now + 60_000;
  const jobs = await cacheRedis.eval(claim, 1, queue, now, lease);
  if (!Array.isArray(jobs)) {
    return [];
  }
  return jobs.flatMap((raw: unknown) => {
    if (typeof raw !== "string") {
      return [];
    }
    const post = article.parse(JSON.parse(raw));
    return [
      {
        post,
        ack: () =>
          cacheRedis.eval(
            'if tonumber(redis.call("zscore",KEYS[1],ARGV[1]))==tonumber(ARGV[2]) then return redis.call("zrem",KEYS[1],ARGV[1]) end return 0',
            1,
            queue,
            raw,
            lease
          ),
      },
    ];
  });
}
