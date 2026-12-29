import { redis } from "@asm/db";
import type { ExternalPost } from "@asm/protocols/contracts";
import { externalPostSchema } from "@asm/protocols/discovery";
import { z } from "zod";

function parseCandidate(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

// Hydrate only the requested slice from the authoritative inventory, including every deletion fence.
// A snapshot contains references only. Losing Redis or the underlying post cannot revive a cached copy.
export async function currentPosts(requested: string[], explicit: boolean) {
  if (!requested.length) {
    return [];
  }
  const oldest = Date.now() - 600_000;
  const readBucket = async (prefix: string) => {
    const rows = await redis.eval(
      `
local result={}
for i=2,#ARGV do
 local id=ARGV[i]
 local author=string.match(id,'^at://([^/]+)/') or ''
 local at=tonumber(redis.call('ZSCORE',KEYS[1],id) or '0')
 local fence=math.max(tonumber(redis.call('HGET',KEYS[3],id) or '0'),tonumber(redis.call('HGET',KEYS[3],author) or '0'))
 local value=''
 if at>tonumber(ARGV[1]) and at>fence then
   value=redis.call('HGET',KEYS[2],id) or ''
 end
 result[#result+1]={at,fence,value}
end
return result`,
      3,
      `${prefix}:time`,
      `${prefix}:posts`,
      `${prefix}:invalidated`,
      oldest,
      ...requested
    );
    return z
      .array(z.tuple([z.number(), z.number(), z.string()]))
      .length(requested.length)
      .parse(rows);
  };
  // The coordinator merges both buckets for opted-in readers. Honor the newer fence from either.
  const [standard, extended] = await Promise.all([
    readBucket("asm:protocols:{inventory:v2}"),
    explicit ? readBucket("asm:protocols:{inventory:explicit:v2}") : undefined,
  ]);
  const posts: ExternalPost[] = [];
  const seen = new Set<string>();
  for (const [index, row] of standard.entries()) {
    const other = extended?.[index];
    const fence = Math.max(row[1], other?.[1] ?? 0);
    const [at, , raw] = other?.[2] ? other : row;
    if (!raw || at <= fence) {
      continue;
    }
    const parsed = externalPostSchema.safeParse(parseCandidate(raw));
    if (
      parsed.success &&
      parsed.data.id === requested[index] &&
      !seen.has(parsed.data.id)
    ) {
      seen.add(parsed.data.id);
      posts.push(parsed.data);
    }
  }
  return posts;
}
