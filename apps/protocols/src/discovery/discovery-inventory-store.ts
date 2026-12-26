import type { ExternalPost } from "@asm/protocols/contracts";
import { ProtocolError } from "@asm/protocols/contracts";
import { externalPostSchema } from "@asm/protocols/discovery";
import type Redis from "ioredis";

// Redis bounds both the number and serialized bytes of public, temporary snapshots.
// A raw stream record never enters this inventory before AppView and author-policy validation.
export const discoveryInventoryRetentionMs = 10 * 60_000;
const retentionMs = discoveryInventoryRetentionMs;
const inventoryScript = `
local now = tonumber(ARGV[2])
local function remove(id)
  local size = tonumber(redis.call('HGET', KEYS[3], id) or '0')
  redis.call('HDEL', KEYS[1], id)
  redis.call('ZREM', KEYS[2], id)
  redis.call('HDEL', KEYS[3], id)
  if size > 0 then redis.call('INCRBY', KEYS[4], -size) end
end
local function invalidated(id)
  local author = string.match(id, '^at://([^/]+)/') or ''
  return math.max(tonumber(redis.call('HGET', KEYS[5], id) or '0'), tonumber(redis.call('HGET', KEYS[5], author) or '0'))
end
if ARGV[1] == 'health' then
  local oldest = now - ${retentionMs}
  local ids = redis.call('ZREVRANGEBYSCORE', KEYS[2], '+inf', oldest, 'LIMIT', 0, 128)
  local result = {redis.call('ZCOUNT', KEYS[2], oldest, '+inf')}
  for _, id in ipairs(ids) do
    if tonumber(redis.call('ZSCORE', KEYS[2], id) or '0') > invalidated(id) then
      local raw = redis.call('HGET', KEYS[1], id)
      if raw then
        local ok, post = pcall(cjson.decode, raw)
        if ok and type(post) == 'table' and type(post.createdAt) == 'string' then
          result[#result + 1] = post.createdAt
        end
      end
    end
  end
  return result
end
if ARGV[1] == 'invalidate' or ARGV[1] == 'put' then
  redis.call('SET', KEYS[8], ARGV[3], 'PX', 900000)
  table.remove(ARGV, 3)
end
if ARGV[1] == 'invalidate' then
  redis.call('HSET', KEYS[5], ARGV[3], now)
  redis.call('ZADD', KEYS[6], now, ARGV[3])
  for _, id in ipairs(redis.call('ZRANGEBYSCORE', KEYS[6], '-inf', now - 900000)) do
    redis.call('ZREM', KEYS[6], id); redis.call('HDEL', KEYS[5], id)
  end
  for _, id in ipairs(redis.call('ZRANGE', KEYS[6], 0, -8193)) do
    redis.call('ZREM', KEYS[6], id); redis.call('HDEL', KEYS[5], id)
  end
  redis.call('PEXPIRE', KEYS[5], 900000); redis.call('PEXPIRE', KEYS[6], 900000)
  return 1
end
if ARGV[1] == 'put' then
  for _, id in ipairs(redis.call('ZRANGEBYSCORE', KEYS[2], '-inf', now - ${retentionMs})) do remove(id) end
  local started = tonumber(ARGV[3])
  for index = 4, #ARGV, 2 do
    local id, value = ARGV[index], ARGV[index + 1]
    local bytes = string.len(id) + string.len(value)
    local existing = tonumber(redis.call('ZSCORE', KEYS[2], id) or '0')
    if bytes <= 32768 and invalidated(id) < started and existing <= started then
      remove(id)
      redis.call('HSET', KEYS[1], id, value)
      redis.call('ZADD', KEYS[2], started, id)
      redis.call('ZADD', KEYS[7], started, id)
      redis.call('HSET', KEYS[3], id, bytes)
      redis.call('INCRBY', KEYS[4], bytes)
    end
  end
  redis.call('ZREMRANGEBYRANK',KEYS[7],0,-2001)
  redis.call('PEXPIRE',KEYS[7],${retentionMs})
  while redis.call('ZCARD', KEYS[2]) > 2000 or tonumber(redis.call('GET', KEYS[4]) or '0') > 25165824 do
    local oldest = redis.call('ZRANGE', KEYS[2], 0, 0)[1]
    if not oldest then break end
    remove(oldest)
  end
  for index = 1, 4 do redis.call('PEXPIRE', KEYS[index], ${retentionMs * 2}) end
  return 1
end
local ids = {}
if #ARGV > 2 then
  for index = 3, #ARGV do ids[#ids + 1] = ARGV[index] end
else
  ids = redis.call('ZREVRANGEBYSCORE', KEYS[2], '+inf', now - ${retentionMs}, 'LIMIT', 0, 2000)
end
local result = {redis.call('GET', KEYS[8]) or ''}
for _, id in ipairs(ids) do
  local at = tonumber(redis.call('ZSCORE', KEYS[2], id) or '0')
  if at > now - ${retentionMs} and at > invalidated(id) then
    local value = redis.call('HGET', KEYS[1], id)
    if value then result[#result + 1] = value end
  end
end
return result
`;

export interface InventoryStore {
  read: (ids?: string[]) => Promise<ExternalPost[]>;
  put: (posts: ExternalPost[], startedAt: number) => Promise<void>;
  invalidate: (target: string) => Promise<void>;
}

export class RedisInventoryStore implements InventoryStore {
  private readonly keys: string[];
  private readonly generationKey: string;
  private readonly redis: Pick<Redis, "eval" | "get">;
  constructor(
    redis: Pick<Redis, "eval" | "get">,
    scope = "asm:protocols:{inventory:v2}"
  ) {
    this.redis = redis;
    this.generationKey = `${scope}:generation`;
    this.keys = [
      "posts",
      "time",
      "sizes",
      "bytes",
      "invalidated",
      "invalidated-time",
      "learning",
    ].map((suffix) => `${scope}:${suffix}`);
    this.keys.push(this.generationKey);
  }
  private pendingSnapshot?: Promise<{
    generation: string;
    posts: ExternalPost[];
  }>;

  // Only public snapshots share a read. Viewer filters, ordering and cursors stay independent.
  async read(ids?: string[]) {
    if (ids) {
      if (!ids.length) {
        return [];
      }
      const snapshot = await this.load(ids);
      return snapshot.posts;
    }
    if (this.pendingSnapshot) {
      // A different replica may have changed the inventory since this read was dispatched.
      const [snapshot, generation] = await Promise.all([
        this.pendingSnapshot,
        this.redis.get(this.generationKey),
      ]);
      if (snapshot.generation === (generation ?? "")) {
        return [...snapshot.posts];
      }
      const fresh = await this.load();
      return fresh.posts;
    }
    this.pendingSnapshot = this.load();
    const pending = this.pendingSnapshot;
    try {
      const snapshot = await pending;
      return [...snapshot.posts];
    } finally {
      if (this.pendingSnapshot === pending) {
        this.pendingSnapshot = undefined;
      }
    }
  }

  private async load(ids?: string[]) {
    const raw = await this.redis.eval(
      inventoryScript,
      this.keys.length,
      ...this.keys,
      "read",
      Date.now(),
      ...(ids ?? [])
    );
    if (!Array.isArray(raw) || typeof raw[0] !== "string") {
      throw new TypeError("Inventory generation unavailable");
    }
    const [generation, ...values] = raw;
    return {
      generation,
      posts: values.flatMap((value: unknown) => {
        if (typeof value !== "string") {
          return [];
        }
        try {
          const parsed = externalPostSchema.safeParse(JSON.parse(value));
          return parsed.success ? [parsed.data] : [];
        } catch {
          return [];
        }
      }),
    };
  }
  async health() {
    const raw: unknown = await this.redis.eval(
      inventoryScript,
      this.keys.length,
      ...this.keys,
      "health",
      Date.now()
    );
    if (!Array.isArray(raw)) {
      throw new TypeError("Inventory health unavailable");
    }
    const [count, ...sample] = raw;
    const latest = Math.max(
      0,
      ...sample.map((value: unknown) =>
        typeof value === "string" ? Date.parse(value) || 0 : 0
      )
    );
    return {
      eligiblePostAt: latest || null,
      inventoryCount: Number(count) || 0,
    };
  }
  async put(posts: ExternalPost[], startedAt: number) {
    if (!posts.length) {
      return;
    }
    this.pendingSnapshot = undefined;
    try {
      await this.redis.eval(
        inventoryScript,
        this.keys.length,
        ...this.keys,
        "put",
        Date.now(),
        crypto.randomUUID(),
        startedAt,
        ...posts.slice(0, 50).flatMap((post) => [post.id, JSON.stringify(post)])
      );
    } catch {
      // Storage loss defers hydration; it must not surface as internal.
      throw new ProtocolError(
        "unavailable",
        "Inventory storage unavailable",
        2
      );
    }
  }
  async invalidate(target: string) {
    this.pendingSnapshot = undefined;
    try {
      await this.redis.eval(
        inventoryScript,
        this.keys.length,
        ...this.keys,
        "invalidate",
        Date.now(),
        crypto.randomUUID(),
        target
      );
    } catch {
      throw new ProtocolError(
        "unavailable",
        "Inventory storage unavailable",
        2
      );
    }
  }
}
