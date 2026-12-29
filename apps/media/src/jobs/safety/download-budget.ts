import { redis } from "@asm/db";

export class ExternalMediaDownloadDeferredError extends Error {
  readonly retryAt: number;
  readonly status: number | undefined;
  constructor(message: string, retryAt: number, status?: number) {
    super(message);
    this.name = "ExternalMediaDownloadDeferredError";
    this.retryAt = retryAt;
    this.status = status;
  }
}

// The allowance counts downloads, not jobs. A rejected gallery must leave
// room for smaller jobs and must not prolong the current window.
const reserve = `
local count = tonumber(redis.call("GET", KEYS[1]) or "0")
local cost = tonumber(ARGV[1])
local ttl = redis.call("PTTL", KEYS[1])
if ttl == -1 then
  redis.call("PEXPIRE", KEYS[1], 60000)
  ttl = 60000
end
if count + cost > tonumber(ARGV[2]) then return math.max(1,ttl) end
redis.call("INCRBY", KEYS[1], cost)
if ttl == -2 then redis.call("PEXPIRE", KEYS[1], 60000) end
return 0
`;

export async function reserveDownloads(
  key: string,
  cost: number,
  limit: number
) {
  if (!Number.isSafeInteger(cost) || cost <= 0 || cost > limit) {
    throw new Error("Invalid download cost");
  }
  const wait = Number(await redis.eval(reserve, 1, key, cost, limit));
  if (wait > 0) {
    throw new ExternalMediaDownloadDeferredError(
      "Mastodon download allowance exhausted",
      Date.now() + wait + Math.floor(Math.random() * 2000)
    );
  }
}
