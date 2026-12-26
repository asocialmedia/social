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
local generation = redis.call('GET',KEYS[8]) or ''
local changes = {}
local nextGeneration = ARGV[3]
local function publish()
  if #changes > 128 then return end
  redis.call('LPUSH',KEYS[9],cjson.encode({generation,nextGeneration,changes}))
  redis.call('LTRIM',KEYS[9],0,127)
  redis.call('PEXPIRE',KEYS[9],900000)
end
local function remove(id)
  if #changes <= 128 then changes[#changes+1] = id end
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
  redis.call('SET',KEYS[8],nextGeneration,'PX',900000)
  table.remove(ARGV, 3)
end
if ARGV[1] == 'invalidate' then
  changes[1] = ARGV[3]
  now = math.max(now,tonumber(redis.call('HGET',KEYS[5],ARGV[3]) or '0'))
  redis.call('HSET', KEYS[5], ARGV[3], now)
  redis.call('ZADD', KEYS[6], now, ARGV[3])
  for _, id in ipairs(redis.call('ZRANGEBYSCORE', KEYS[6], '-inf', now - 900000)) do
    redis.call('ZREM', KEYS[6], id); redis.call('HDEL', KEYS[5], id)
  end
  for _, id in ipairs(redis.call('ZRANGE', KEYS[6], 0, -8193)) do
    redis.call('ZREM', KEYS[6], id); redis.call('HDEL', KEYS[5], id)
  end
  redis.call('PEXPIRE', KEYS[5], 900000); redis.call('PEXPIRE', KEYS[6], 900000)
  publish()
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
  publish()
  return 1
end
local ids, removed, incremental = {}, {}, false
if ARGV[1] == 'ids' then
  for index = 3, #ARGV do ids[#ids + 1] = ARGV[index] end
elseif ARGV[3] ~= '' and generation ~= '' then
  local current = generation
  if current ~= ARGV[3] then
    local count = 0
    for offset=0,127 do
      local encoded = redis.call('LINDEX',KEYS[9],offset)
      if not encoded then break end
      local entry = cjson.decode(encoded)
      if entry[2] ~= current then break end
      count = count + #entry[3]
      if count > 512 then break end
      current = entry[1]
      for i=1,#entry[3] do removed[entry[3][i]] = true end
      if current == ARGV[3] then break end
    end
  end
  incremental = current == ARGV[3]
end
if incremental then
  for id in pairs(removed) do ids[#ids+1] = id end
elseif ARGV[1] ~= 'ids' then
  ids = redis.call('ZREVRANGEBYSCORE', KEYS[2], '+inf', now - ${retentionMs}, 'LIMIT', 0, 2000)
end
local result = {generation,incremental and 1 or 0}
for _, id in ipairs(ids) do
  local at = tonumber(redis.call('ZSCORE', KEYS[2], id) or '0')
  local value = false
  if at > now - ${retentionMs} and at > invalidated(id) then
    value = redis.call('HGET', KEYS[1], id)
  end
  if value or incremental then
    result[#result+1] = id
    result[#result+1] = at
    result[#result+1] = value or ''
  end
end
return result
`;

export interface InventoryStore {
  read: (ids?: string[]) => Promise<ExternalPost[]>;
  put: (posts: ExternalPost[], startedAt: number) => Promise<void>;
  invalidate: (target: string) => Promise<void>;
}

interface InventorySnapshot {
  generation: string;
  rows: { post: ExternalPost; at: number }[];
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
    this.keys.push(this.generationKey, `${scope}:changes`);
  }
  private snapshot?: InventorySnapshot;
  private pendingSnapshot?: Promise<InventorySnapshot>;

  // Each read checks Redis. Only a contiguous chain of generations permits reuse.
  async read(ids?: string[]) {
    if (ids) {
      if (!ids.length) {
        return [];
      }
      const snapshot = await this.load(ids);
      return snapshot.rows.map((row) => row.post);
    }
    if (this.pendingSnapshot) {
      const [snapshot, generation] = await Promise.all([
        this.pendingSnapshot,
        this.redis.get(this.generationKey),
      ]);
      if (snapshot.generation && snapshot.generation === generation) {
        return RedisInventoryStore.live(snapshot);
      }
      const fresh = await this.load();
      return RedisInventoryStore.live(fresh);
    }
    const pending = this.load();
    this.pendingSnapshot = pending;
    try {
      const snapshot = await pending;
      if (this.pendingSnapshot === pending) {
        this.snapshot = snapshot;
      }
      return RedisInventoryStore.live(snapshot);
    } finally {
      if (this.pendingSnapshot === pending) {
        this.pendingSnapshot = undefined;
      }
    }
  }

  private static live(snapshot: InventorySnapshot) {
    const cutoff = Date.now() - retentionMs;
    return snapshot.rows
      .filter((row) => row.at > cutoff)
      .map((row) => row.post);
  }

  private async load(ids?: string[]): Promise<InventorySnapshot> {
    const previous = ids ? undefined : this.snapshot;
    const raw: unknown = await this.redis.eval(
      inventoryScript,
      this.keys.length,
      ...this.keys,
      ids ? "ids" : "read",
      Date.now(),
      ...(ids ?? [previous?.generation ?? ""])
    );
    if (
      !Array.isArray(raw) ||
      typeof raw[0] !== "string" ||
      raw.length % 3 !== 2
    ) {
      throw new TypeError("Inventory generation unavailable");
    }
    const [generation, incremental] = raw;
    if (previous && incremental && generation === previous.generation) {
      return previous;
    }
    const changed = new Set<string>();
    const rows: InventorySnapshot["rows"] = [];
    for (let i = 2; i < raw.length; i += 3) {
      const id: unknown = raw[i];
      const at = Number(raw[i + 1]);
      const value: unknown = raw[i + 2];
      if (typeof id !== "string") {
        throw new TypeError("Invalid inventory key");
      }
      changed.add(id);
      if (typeof value !== "string" || !value || !Number.isFinite(at)) {
        continue;
      }
      try {
        const parsed = externalPostSchema.safeParse(JSON.parse(value));
        if (parsed.success && parsed.data.id === id) {
          rows.push({ post: parsed.data, at });
        }
      } catch {
        // Ignore malformed replacements, including any previously cached copy.
      }
    }
    if (incremental && previous) {
      const cutoff = Date.now() - retentionMs;
      for (const row of previous.rows) {
        if (
          row.at > cutoff &&
          !changed.has(row.post.id) &&
          !changed.has(row.post.author.id)
        ) {
          rows.push(row);
        }
      }
      rows.sort((a, b) => b.at - a.at || (a.post.id < b.post.id ? 1 : -1));
    }
    return { generation, rows };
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
