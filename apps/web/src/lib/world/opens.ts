import { cacheRedis } from "@asm/db";
import { abortable } from "@asm/protocols/discovery";

import type { WorldStory } from "./stories";

function dailyKey() {
  return `asm:world:{opens-${new Date().toISOString().slice(0, 10)}}`;
}

// A bounded HyperLogLog per active story avoids retaining individual visitor records.
// Store the estimates together so the public feed needs only one Redis read.
const record = `
  if redis.call('PFADD', KEYS[2], ARGV[2]) == 1 then
    redis.call('EXPIRE', KEYS[2], 86400)
    redis.call('HSET', KEYS[1], ARGV[1], redis.call('PFCOUNT', KEYS[2]))
    redis.call('EXPIRE', KEYS[1], 86400)
  end
  return redis.call('HGET', KEYS[1], ARGV[1])
`;

export async function recordOpen(key: string, viewer: string) {
  const daily = dailyKey();
  return Number(
    await abortable(
      cacheRedis.eval(record, 2, daily, `${daily}:${key}`, key, viewer),
      AbortSignal.timeout(500)
    )
  );
}

export async function readOpens(
  stories: WorldStory[]
): Promise<Record<string, number>> {
  try {
    const counts = await abortable(
      cacheRedis.hmget(dailyKey(), ...stories.map((story) => story.key)),
      AbortSignal.timeout(250)
    );
    return Object.fromEntries(
      stories.flatMap(({ key }, index) =>
        counts[index] ? [[key, Number(counts[index])]] : []
      )
    );
  } catch {
    return {};
  }
}
