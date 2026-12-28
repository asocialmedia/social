import type { consumeSourceBudget } from "./source-budget";
import { retryAfterMs } from "./transport";

type CircuitStore = Parameters<typeof consumeSourceBudget>[0];

// A failed transport and a 5xx each count once. Explicit refusals and client
// cancellation never let another caller trip a host's outage breaker.
export async function mastodonCircuit<
  T extends {
    status: number;
    headers: { get: (name: string) => string | null };
  },
>(
  store: CircuitStore,
  prefix: string,
  signal: AbortSignal,
  request: () => Promise<T>
) {
  const failures = `${prefix}:failures`;
  const pause = `${prefix}:pause`;
  if (
    (await store.eval("return redis.call('EXISTS',KEYS[1])", 1, pause)) === 1
  ) {
    throw new Error("Mastodon server cooling down");
  }
  signal.throwIfAborted();
  const failed = async () => {
    await store.eval(
      `
local n=redis.call('INCR',KEYS[1])
if n==1 then redis.call('EXPIRE',KEYS[1],60) end
if n>=3 then
 redis.call('SET',KEYS[2],1,'EX',60,'NX')
 redis.call('DEL',KEYS[1])
end`,
      2,
      failures,
      pause
    );
  };
  let response: T;
  try {
    response = await request();
  } catch (error) {
    if (!signal.aborted) {
      await failed();
    }
    throw error;
  }
  if (response.status === 429) {
    const delay = Math.min(
      900_000,
      Math.max(
        1000,
        retryAfterMs(response.headers.get("retry-after")) ?? 300_000
      )
    );
    await store.eval(
      "if redis.call('PTTL',KEYS[1])<tonumber(ARGV[1]) then redis.call('SET',KEYS[1],'1','PX',ARGV[1]) end",
      1,
      pause,
      delay
    );
  } else if (response.status >= 500) {
    await failed();
  }
  return response;
}
