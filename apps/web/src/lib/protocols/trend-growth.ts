import { createHash } from "node:crypto";

import type { cacheRedis } from "@asm/db";
import type { ExternalPost } from "@asm/protocols/contracts";
import { abortable, externalTrendEvidence } from "@asm/protocols/discovery";

type Observation = { source?: ExternalPost["source"] } & Pick<
  ExternalPost,
  "id" | "revision" | "upstreamCounts" | "countersObservedAt"
>;
const lifetime = 1800;

// Two observed samples per slot, at most 65,536 slots. A collision loses an
// optional signal, never transfers popularity between posts or revisions.
function sample(post: Observation) {
  const digest = createHash("sha256")
    .update(JSON.stringify([post.id, post.revision]))
    .digest("hex")
    .slice(0, 32);
  const [, likes, reposts, , quotes] = externalTrendEvidence(
    post.upstreamCounts,
    0
  );
  return {
    digest,
    key: `asm:{bluesky-growth:v1}:${digest.slice(0, 4)}`,
    // Half-point units. Reply storms alone cannot produce an endorsement spike.
    units: 2 * likes + 4 * reposts + 3 * quotes,
  };
}

// Only new highs move the clock or renew expiry. Roll the baseline after a
// completed five-minute window, keeping the previous high as the next anchor.
const observe = `
local now=tonumber(redis.call('TIME')[1])
local function update(key,digest,units,at)
 local expires=at+tonumber(ARGV[1])
 if at>now+5 or expires<=now then return end
 local old=redis.call('GET',key)
 if not old then
  redis.call('SET', key, table.concat({digest,at,units,at,units},':'), 'EXAT',expires)
 else
  local id,start,base,peak,high=string.match(old,'^(%x+):(%d+):(%d+):(%d+):(%d+)$')
  if id==digest and at>tonumber(peak) and units>tonumber(high) then
   if tonumber(peak)-tonumber(start)>=300 then start,base=peak,high end
   redis.call('SET',key,table.concat({digest,start,base,at,units},':'),'EXAT',expires)
  end
 end
end
for i,key in ipairs(KEYS) do
 update(key,ARGV[3*i-1],tonumber(ARGV[3*i]),tonumber(ARGV[3*i+1]))
end
return 1`;

// Interleave sources before applying the Redis I/O bound. Preserve the full
// allowance for one source when the other has fewer observations.
export function growthWindow<T extends { source?: string }>(
  posts: readonly T[],
  limit: number
) {
  const groups = new Map<string, T[]>();
  for (const post of posts) {
    const key = post.source ?? "";
    const group = groups.get(key) ?? [];
    if (group.length < limit) {
      group.push(post);
    }
    groups.set(key, group);
  }
  const result: T[] = [];
  for (let i = 0; i < limit; i += 1) {
    const before = result.length;
    for (const group of groups.values()) {
      if (group[i]) {
        result.push(group[i]);
      }
      if (result.length >= limit) {
        return result;
      }
    }
    if (before === result.length) {
      break;
    }
  }
  return result;
}
export async function recordTrendGrowth(
  store: Pick<typeof cacheRedis, "eval">,
  posts: readonly Observation[]
) {
  if (!posts.length) {
    return;
  }
  try {
    const rows = growthWindow(posts, 32).flatMap((post) => {
      const at = post.countersObservedAt;
      return at !== undefined && Number.isSafeInteger(at)
        ? [{ ...sample(post), at: Math.floor(at / 1000) }]
        : [];
    });
    if (!rows.length) {
      return;
    }
    await abortable(
      store.eval(
        observe,
        rows.length,
        ...rows.map((row) => row.key),
        lifetime,
        ...rows.flatMap((row) => [row.digest, row.units, row.at])
      ),
      AbortSignal.timeout(150)
    );
  } catch {
    // Public counter history is optional during a cache outage.
  }
}

export function growthBoost(
  baseline: number,
  current: number,
  seconds: number,
  age: number
) {
  if (!(
    baseline >= 0 &&
    current > baseline &&
    seconds >= 60 &&
    seconds <= lifetime &&
    age >= 0 &&
    age < lifetime
  )) {
    return 0;
  }
  // Normalize to a 15-minute interval, shrink thin evidence and discount
  // growth on already popular posts. Halve credit every ten minutes.
  const gain = current - baseline;
  const rate =
    (gain * 900) / (Math.max(180, seconds) * Math.sqrt(1 + baseline));
  return 1.5 * (rate / (rate + 4)) * (gain / (gain + 5)) * 2 ** (-age / 600);
}

export async function readTrendGrowth(
  store: Pick<typeof cacheRedis, "mget">,
  posts: readonly Observation[],
  now = Date.now()
) {
  const result = new Map<string, number>();
  if (!posts.length) {
    return result;
  }
  try {
    const window = growthWindow(posts, 64);
    const rows = window.map(sample);
    const values = await abortable(
      store.mget(...rows.map((row) => row.key)),
      AbortSignal.timeout(25)
    );
    for (const [i, row] of rows.entries()) {
      const fields = values[i]?.split(":");
      if (fields?.length !== 5 || fields[0] !== row.digest) {
        continue;
      }
      const [start, base, peak, high] = fields.slice(1).map(Number);
      if (
        ![start, base, peak, high].every(Number.isSafeInteger) ||
        row.units < high
      ) {
        continue;
      }
      const boost = growthBoost(
        base / 2,
        high / 2,
        peak - start,
        Math.floor(now / 1000) - peak
      );
      if (boost > 0) {
        result.set(window[i].id, boost);
      }
    }
  } catch {
    // The existing momentum score remains available without prior observations.
  }
  return result;
}
