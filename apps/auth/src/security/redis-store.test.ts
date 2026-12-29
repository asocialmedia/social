import { beforeEach, describe, expect, mock, test } from "bun:test";

// Fake ioredis client exposing just the pipeline surface the redis store
// uses (INCR + EXPIRE), with an injectable failure mode for fallback tests.
const counters = new Map<string, number>();

function resetFake() {
  counters.clear();
}

class FakePipeline {
  ops: (() => [Error | null, unknown])[] = [];
  exec() {
    return Promise.all(this.ops.map((op) => op()));
  }
  incr(key: string) {
    this.ops.push(() => {
      const next = (counters.get(key) ?? 0) + 1;
      counters.set(key, next);
      return [null, next];
    });
    return this;
  }
  expire(_key: string, _ttl: number) {
    this.ops.push(() => [null, 1]);
    return this;
  }
}

let failing = false;

const fakeClient = {
  get(key: string) {
    return Promise.resolve(counters.get(key)?.toString() ?? null);
  },
  pipeline() {
    if (failing) {
      throw new Error("connection refused");
    }
    return new FakePipeline();
  },
};

const realLogger = await import("@asm/logger");

mock.module("@asm/logger", () => ({
  ...realLogger,
  createLogger: () => ({
    error: () => {},
    info: () => {},
    warn: () => {},
  }),
}));

const { createRedisRateLimitStore, REDIS_RATE_LIMIT_TIMEOUT_MS } =
  await import("./redis-store");

describe("createRedisRateLimitStore", () => {
  beforeEach(() => {
    resetFake();
    failing = false;
  });

  test("counts hits within a window and trips at max", async () => {
    const store = createRedisRateLimitStore(() => fakeClient as never);
    const now = 1_000_000;

    // Sequential hits are the point: each request consumes budget.
    const first = await store.hit("anon:1.2.3.4", 60_000, 3, now);
    const second = await store.hit("anon:1.2.3.4", 60_000, 3, now);
    const third = await store.hit("anon:1.2.3.4", 60_000, 3, now);
    expect([first, second, third].every((result) => !result.hit)).toBe(true);

    const fourth = await store.hit("anon:1.2.3.4", 60_000, 3, now);
    expect(fourth.hit).toBe(true);
    expect(fourth.retryAfterSeconds).toBeGreaterThan(0);
  });

  test("separates keys by limiter and window bucket", async () => {
    const store = createRedisRateLimitStore(() => fakeClient as never);
    const windowMs = 60_000;
    const early = 0;
    const late = windowMs + 1;

    await store.hit("burst:5.5.5.5", windowMs, 1, early);
    const sameWindow = await store.hit(
      "burst:5.5.5.5",
      windowMs,
      1,
      early + 1000
    );
    expect(sameWindow.hit).toBe(true);

    // A later window bucket is a fresh counter.
    const nextWindow = await store.hit("burst:5.5.5.5", windowMs, 1, late);
    expect(nextWindow.hit).toBe(false);
  });

  test("enforces the current window when redis throws", async () => {
    failing = true;
    const store = createRedisRateLimitStore(() => fakeClient as never);
    const result = await store.hit("anon:9.9.9.9", 60_000, 1, 1_000_000);
    expect(result.hit).toBe(false);
    const blocked = await store.hit("anon:9.9.9.9", 60_000, 1, 1_000_001);
    expect(blocked.hit).toBe(true);
  });

  test("uses the local window promptly when redis never answers", async () => {
    const unresponsiveClient = {
      pipeline() {
        return {
          // eslint-disable-next-line promise/avoid-new -- deliberately never-settling Redis operation
          exec: () => new Promise(() => {}),
          expire() {
            return this;
          },
          incr() {
            return this;
          },
        };
      },
    };
    const store = createRedisRateLimitStore(() => unresponsiveClient as never);
    const startedAt = performance.now();

    const result = await store.hit("strict:9.9.9.9:sign-in", 60_000, 1, 10_000);

    expect(result).toEqual({ hit: false, retryAfterSeconds: 0 });
    expect(performance.now() - startedAt).toBeLessThan(
      REDIS_RATE_LIMIT_TIMEOUT_MS * 2
    );
  });
});

test("credential inspections preserve the failure budget and expire with the Redis bucket", async () => {
  const store = createRedisRateLimitStore(() => fakeClient as never);
  const inspect = (now: number) =>
    store.inspect?.("credential-failure:fixture", 60_000, 1, now);
  expect(await inspect(100)).toMatchObject({ hit: false });
  expect(await inspect(200)).toMatchObject({ hit: false });
  await store.hit("credential-failure:fixture", 60_000, 1, 300);
  expect(await inspect(59_000)).toEqual({ hit: true, retryAfterSeconds: 1 });
  expect(await inspect(60_000)).toMatchObject({ hit: false });
});

test("an outage and recovery do not reset a local failure budget or extend its bucket", async () => {
  failing = false;
  resetFake();
  const store = createRedisRateLimitStore(() => fakeClient as never);
  const key = "credential-failure:outage";
  await store.hit(key, 60_000, 2, 59_500);
  failing = true;
  await store.hit(key, 60_000, 2, 59_600);
  expect(await store.inspect?.(key, 60_000, 2, 59_700)).toEqual({
    hit: true,
    retryAfterSeconds: 1,
  });
  failing = false;
  expect(await store.hit(key, 60_000, 2, 59_800)).toMatchObject({ hit: true });
  expect(await store.hit(key, 60_000, 2, 60_000)).toMatchObject({ hit: false });
});

test("another replica's observed spend survives a lost Redis connection without double counting", async () => {
  failing = false;
  resetFake();
  const a = createRedisRateLimitStore(() => fakeClient as never);
  const b = createRedisRateLimitStore(() => fakeClient as never);
  const key = "anon:shared";
  await a.hit(key, 60_000, 3, 10);
  await a.hit(key, 60_000, 3, 20);
  expect(await b.hit(key, 60_000, 3, 30)).toMatchObject({ hit: false });
  failing = true;
  expect(await b.hit(key, 60_000, 3, 40)).toMatchObject({ hit: true });
  failing = false;
  expect(await b.hit(key, 60_000, 3, 60_000)).toMatchObject({ hit: false });
});

test("a partial pipeline reply cannot replace the local budget", async () => {
  const incomplete = {
    pipeline: () => ({
      incr() {},
      expire() {},
      exec: () => [[null, 100]],
    }),
  };
  const store = createRedisRateLimitStore(() => incomplete as never);
  expect(await store.hit("anon:partial", 60_000, 1, 100)).toMatchObject({
    hit: false,
  });
  expect(await store.hit("anon:partial", 60_000, 1, 200)).toMatchObject({
    hit: true,
  });
});
