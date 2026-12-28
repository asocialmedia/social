interface BudgetStore {
  eval: (
    script: string,
    numberOfKeys: number,
    ...args: (string | number)[]
  ) => Promise<unknown>;
}

const budgetScript = `
local time = redis.call('TIME')
local now = tonumber(time[1]) * 1000 + math.floor(tonumber(time[2]) / 1000)
local interval = tonumber(ARGV[1])
local capacity = tonumber(ARGV[2]) * interval
local next = math.max(now, tonumber(redis.call('GET', KEYS[1]) or now)) + interval
if next - now > capacity then return math.ceil((next - now - capacity) / 1000) end
redis.call('SET', KEYS[1], next, 'PX', math.ceil(capacity * 2))
return 0
`;

// One Redis clock and a single atomic reservation across every replica.
// The caller scopes the key by source and principal. Rejection spends no tokens.
export async function consumeSourceBudget(
  store: BudgetStore,
  key: string,
  { limit, burst }: { limit: number; burst: number }
): Promise<number> {
  if (
    !key ||
    !Number.isSafeInteger(limit) ||
    !Number.isSafeInteger(burst) ||
    limit < 1 ||
    burst < 1
  ) {
    throw new RangeError("Invalid source budget");
  }
  const retry = await store.eval(budgetScript, 1, key, 60_000 / limit, burst);
  if (typeof retry !== "number" || !Number.isSafeInteger(retry) || retry < 0) {
    throw new Error("Invalid source budget response");
  }
  return retry;
}
