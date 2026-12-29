import { createExternalTopicMatcher } from "@asm/protocols/contracts";
import type { ExternalPost } from "@asm/protocols/contracts";
import {
  blueskyMediaIsExplicit,
  hasRestrictedDiscoveryLabels,
  isAuthenticationNotice,
  isFeedPromotion,
} from "@asm/protocols/discovery";
import type Redis from "ioredis";
import { z } from "zod";

import { discoveryInventoryRetentionMs } from "./discovery-inventory-store";

const minute = 60_000;
const maxRows = 400;
const batchSize = 16;
const publicId = z
  .string()
  .max(512)
  .regex(/^at:\/\/did:(?:plc|web):[^/]+\/app\.bsky\.feed\.post\/[^/]+$/u);

// Recheck recent originals before the inventory expires without
// increasing the lifetime of a body, a visibility decision or a safety verdict.
// A watch only selects local, already verified rows. No query leaves ASM here.
export function rotationCandidates(
  posts: ExternalPost[],
  watched: readonly string[],
  now: number
) {
  const topics = [...new Set(watched)].slice(0, 320);
  const bySubject = new Map<
    string,
    {
      id: string;
      author: string;
      score: number;
      clip: boolean;
      recent: boolean;
    }[]
  >();
  if (!topics.length) {
    return [];
  }
  for (const post of posts) {
    const age = (now - Date.parse(post.createdAt)) / minute;
    const clip = post.media.some((asset) => asset.type === "video");
    if (
      post.source !== "bluesky" ||
      post.replyTo ||
      !publicId.safeParse(post.id).success ||
      !Number.isFinite(age) ||
      age < -1 ||
      age >= (clip ? 72 : 12) * 60
    ) {
      continue;
    }
    const match = createExternalTopicMatcher(post);
    const topic = topics.find((term) => match(term) >= 0.5);
    if (
      !topic ||
      hasRestrictedDiscoveryLabels(post) ||
      blueskyMediaIsExplicit(post) ||
      isFeedPromotion(post) ||
      isAuthenticationNotice(post.text)
    ) {
      continue;
    }
    const { likes = 0, reposts = 0, quotes = 0 } = post.upstreamCounts;
    const votes = likes + 2 * reposts + quotes;
    const recent = age < 60;
    if (!recent && !votes && !clip) {
      continue;
    }
    const score =
      (match(topic) * (1 + Math.log1p(votes))) /
      (1 + Math.max(0, age) / (clip ? 360 : 60));
    const rows = bySubject.get(topic) ?? [];
    rows.push({ id: post.id, author: post.author.id, score, clip, recent });
    bySubject.set(topic, rows);
  }
  // Round-robin across interests, formats and ages. The same person cannot
  // monopolize the recheck queue by posting a batch of similar items.
  const lanes = [...bySubject.values()].flatMap((rows) => {
    rows.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
    return [
      rows.filter((row) => row.clip),
      rows.filter((row) => !row.clip && row.recent),
      rows.filter((row) => !row.clip && !row.recent),
    ];
  });
  const result: { id: string; clip: boolean; recent: boolean }[] = [];
  const authors = new Map<string, number>();
  for (let i = 0; result.length < maxRows; i += 1) {
    let more = false;
    for (const lane of lanes) {
      const row = lane[i];
      if (!row) {
        continue;
      }
      more = true;
      const count = authors.get(row.author) ?? 0;
      if (count >= 2) {
        continue;
      }
      authors.set(row.author, count + 1);
      result.push({ id: row.id, clip: row.clip, recent: row.recent });
      if (result.length === maxRows) {
        break;
      }
    }
    if (!more) {
      break;
    }
  }
  return result;
}

// Store only identifiers and last verification times. The current inventory
// clock is authoritative. A missed refresh is recoverable for a short grace
// period, always shorter than the post and author invalidation fences.
const release = `
if redis.call('GET',KEYS[1])~=ARGV[1] then return 0 end
for i=2,#ARGV do
  local at=redis.call('ZSCORE',KEYS[3],ARGV[i])
  if at then
    redis.call('ZREM',KEYS[3],ARGV[i])
    redis.call('ZADD',KEYS[2],'NX',at,ARGV[i])
  end
end
redis.call('PEXPIRE',KEYS[2],840000)
return 1`;
const reserve = `
if redis.call('GET',KEYS[1])~=ARGV[1] then return {} end
local now=tonumber(ARGV[2])
local horizon=tonumber(ARGV[3])
local limit=tonumber(ARGV[4])
local function valid(id,at)
  local actor=string.match(id,'^at://([^/]+)/')
  return actor and at>now-horizon and at<=now and
    at>tonumber(redis.call('HGET',KEYS[3],id) or '0') and
    at>tonumber(redis.call('HGET',KEYS[3],actor) or '0')
end
redis.call('ZREMRANGEBYSCORE',KEYS[4],'-inf',now-horizon)
redis.call('ZREMRANGEBYSCORE',KEYS[5],'-inf',now-horizon)
for i=5,#ARGV do
  local id=ARGV[i]
  local at=tonumber(redis.call('ZSCORE',KEYS[2],id) or '0')
  if valid(id,at) and at>tonumber(redis.call('ZSCORE',KEYS[5],id) or '0') then
    redis.call('ZADD',KEYS[4],at,id)
  end
end
local result={}
for _,id in ipairs(redis.call('ZRANGEBYSCORE',KEYS[4],'-inf',now-420000,'LIMIT',0,128)) do
  local at=tonumber(redis.call('ZSCORE',KEYS[4],id))
  local latest=tonumber(redis.call('ZSCORE',KEYS[2],id) or '0')
  if not valid(id,at) then
    redis.call('ZREM',KEYS[4],id)
  elseif latest>at then
    redis.call('ZADD',KEYS[4],latest,id)
  else
    redis.call('ZREM',KEYS[4],id)
    redis.call('ZADD',KEYS[5],at,id)
    table.insert(result,id)
    if #result>=limit then break end
  end
end
redis.call('ZREMRANGEBYRANK',KEYS[4],0,-801)
redis.call('ZREMRANGEBYRANK',KEYS[5],0,-1601)
redis.call('PEXPIRE',KEYS[4],horizon)
redis.call('PEXPIRE',KEYS[5],horizon)
return result`;

export function createDiscoveryRotation(options: {
  redis: Pick<Redis, "set" | "eval">;
  read: () => Promise<ExternalPost[]>;
  watched: () => string[];
  enqueue: (ids: string[], at: number) => Promise<boolean>;
  busy: () => Promise<boolean>;
  scope?: string;
  now?: () => number;
}) {
  const now = options.now ?? Date.now;
  const scope = options.scope ?? "asm:protocols:{inventory:v2}";
  const lock = `${scope}:rotation:lease`;
  let next = 0;
  return async () => {
    const at = now();
    if (at < next) {
      return;
    }
    next = at + 15_000;
    const owner = crypto.randomUUID();
    if ((await options.redis.set(lock, owner, "PX", 14_000, "NX")) !== "OK") {
      return;
    }
    if (await options.busy()) {
      return { deferred: true };
    }
    const topics = options.watched();
    const candidates = rotationCandidates(
      topics.length ? await options.read() : [],
      topics,
      at
    );
    const reserved: unknown = await options.redis.eval(
      reserve,
      5,
      lock,
      `${scope}:time`,
      `${scope}:invalidated`,
      `${scope}:rotation:due`,
      `${scope}:rotation:attempted`,
      owner,
      now(),
      discoveryInventoryRetentionMs + 4 * minute,
      batchSize,
      ...candidates.map((row) => row.id)
    );
    const ids = z.array(publicId).max(batchSize).parse(reserved);
    let queued = 0;
    if (ids.length) {
      try {
        if (await options.enqueue(ids, at)) {
          queued = ids.length;
        }
      } finally {
        if (!queued) {
          await options.redis.eval(
            release,
            3,
            lock,
            `${scope}:rotation:due`,
            `${scope}:rotation:attempted`,
            owner,
            ...ids
          );
        }
      }
    }
    return {
      deferred: false,
      candidates: candidates.length,
      clips: candidates.filter((row) => row.clip).length,
      recent: candidates.filter((row) => row.recent).length,
      reserved: ids.length,
      queued,
    };
  };
}
