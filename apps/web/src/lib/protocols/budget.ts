import { redis } from "@asm/db";
import { consumeSourceBudget } from "@asm/protocols/discovery";

export class ProtocolBudgetError extends Error {
  readonly retryAfter: number;
  constructor(retryAfter: number) {
    super("rate_limited");
    this.name = "ProtocolBudgetError";
    this.retryAfter = retryAfter;
  }
}

export async function consumeProtocolBudget(
  identity: string,
  kind: "read" | "feedback",
  account = false,
  audience?: "guest" | "global"
): Promise<void> {
  let limits = { feedback: [600, 100], read: [6000, 600] };
  if (account) {
    limits = { feedback: [30, 10], read: [120, 20] };
  }
  if (audience === "guest") {
    limits = { feedback: [30, 10], read: [120, 30] };
  }
  if (audience === "global") {
    limits = { feedback: [6000, 200], read: [60_000, 2000] };
  }
  const [limit = 1, burst = 1] = limits[kind];
  const wait = await consumeSourceBudget(
    redis,
    `ratelimit:protocols:${kind}:${audience ?? (account ? "account" : "ingress")}:${identity}`,
    { limit, burst }
  );
  if (wait > 0) {
    throw new ProtocolBudgetError(wait);
  }
}

export async function consumeExternalCreationBudget(
  userId: string
): Promise<void> {
  const wait = await redis.eval(
    `
local now = tonumber(redis.call('TIME')[1])
local day = math.floor(now / 86400)
local count = redis.call('HGET', KEYS[1], 'day') == tostring(day) and tonumber(redis.call('HGET', KEYS[1], 'count') or '0') or 0
if count >= 1000 then return 86400 - now % 86400 end
redis.call('HSET', KEYS[1], 'day', day, 'count', count + 1)
redis.call('EXPIRE', KEYS[1], 172800)
return 0
`,
    1,
    `ratelimit:protocols:retention:${userId}`
  );
  if (Number(wait) > 0) {
    throw new ProtocolBudgetError(Number(wait));
  }
}
