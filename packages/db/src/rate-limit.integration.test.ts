import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  setSystemTime,
  test,
} from "bun:test";

import {
  consumeRateLimit as limitFixed,
  consumeRateLimitSliding as limitSliding,
} from "./rate-limit";
import { claimOnce as claimRedisKey, redis } from "./redis";
import { withoutRedis } from "./redis-integration-fixtures";

const CLOCK_START = 1_800_000_000_000;

let namespace: string;

afterAll(() => redis.disconnect());

beforeEach(() => {
  namespace = crypto.randomUUID();
  setSystemTime(new Date(CLOCK_START));
});

afterEach(() => {
  setSystemTime();
});

function consumeRateLimit(options: Parameters<typeof limitFixed>[0]) {
  return limitFixed({ ...options, bucket: `${namespace}:${options.bucket}` });
}

function consumeRateLimitSliding(options: Parameters<typeof limitSliding>[0]) {
  return limitSliding({ ...options, bucket: `${namespace}:${options.bucket}` });
}

function claimOnce(key: string, seconds: number) {
  return claimRedisKey(`test:${namespace}:${key}`, seconds);
}

const LIMIT_ONE = { bucket: "t", identifier: "a", limit: 5, windowSeconds: 60 };

describe("consumeRateLimit", () => {
  test("allows requests under the limit and reports remaining budget", async () => {
    const first = await consumeRateLimit({
      bucket: "test",
      identifier: "ip-1",
      limit: 3,
      windowSeconds: 60,
    });
    expect(first.allowed).toBe(true);
    expect(first.remaining).toBe(2);

    await consumeRateLimit({
      bucket: "test",
      identifier: "ip-1",
      limit: 3,
      windowSeconds: 60,
    });
    const third = await consumeRateLimit({
      bucket: "test",
      identifier: "ip-1",
      limit: 3,
      windowSeconds: 60,
    });
    expect(third.allowed).toBe(true);
    expect(third.remaining).toBe(0);
  });

  test("blocks the request that exceeds the limit", async () => {
    const hits = [
      await consumeRateLimit(LIMIT_ONE),
      await consumeRateLimit(LIMIT_ONE),
      await consumeRateLimit(LIMIT_ONE),
      await consumeRateLimit(LIMIT_ONE),
      await consumeRateLimit(LIMIT_ONE),
    ];
    expect(hits.every((hit) => hit.allowed)).toBe(true);

    const sixth = await consumeRateLimit(LIMIT_ONE);
    expect(sixth.allowed).toBe(false);
    expect(sixth.retryAfterSeconds).toBeGreaterThan(0);
  });

  test("tracks identifiers independently", async () => {
    await consumeRateLimit({
      bucket: "t",
      identifier: "x",
      limit: 1,
      windowSeconds: 60,
    });
    const blocked = await consumeRateLimit({
      bucket: "t",
      identifier: "x",
      limit: 1,
      windowSeconds: 60,
    });
    const otherOk = await consumeRateLimit({
      bucket: "t",
      identifier: "y",
      limit: 1,
      windowSeconds: 60,
    });
    expect(blocked.allowed).toBe(false);
    expect(otherOk.allowed).toBe(true);
  });

  test("fails open when redis is unavailable", async () => {
    const result = await withoutRedis(() =>
      consumeRateLimit({
        bucket: "t",
        identifier: "z",
        limit: 1,
        windowSeconds: 60,
      })
    );
    expect(result.allowed).toBe(true);
  });

  test("reports a Redis pipeline command error as unavailable", async () => {
    const window = Math.floor(CLOCK_START / 1000 / LIMIT_ONE.windowSeconds);
    const key = `ratelimit:${namespace}:${LIMIT_ONE.bucket}:${LIMIT_ONE.identifier}:${window}`;
    await redis.set(key, "not a counter", "EX", LIMIT_ONE.windowSeconds);

    expect(
      await consumeRateLimit({ ...LIMIT_ONE, failClosed: true })
    ).toMatchObject({
      allowed: false,
      remaining: 0,
      unavailable: true,
    });
  });
});

describe("claimOnce", () => {
  test("first claim wins, second claim loses", async () => {
    const key = "seen:post1:u1";
    expect(await claimOnce(key, 3600)).toBe(true);
    expect(await claimOnce(key, 3600)).toBe(false);
  });

  test("different keys claim independently", async () => {
    expect(await claimOnce("k1", 60)).toBe(true);
    expect(await claimOnce("k2", 60)).toBe(true);
  });

  test("fails open when redis is unavailable", async () => {
    expect(await withoutRedis(() => claimOnce("unreachable", 60))).toBe(true);
  });
});

describe("consumeRateLimitSliding", () => {
  const TYPING = {
    bucket: "typing",
    identifier: "u1",
    limit: 3,
    windowSeconds: 10,
  };

  // Every shape of assertion below is "was this allowed", so one helper that
  // answers that keeps the tests free of await-in-loop and of reading a member
  // straight off an await.
  async function allowed(options: typeof TYPING): Promise<boolean> {
    const result = await consumeRateLimitSliding(options);
    return result.allowed;
  }

  // Fires `count` requests at the same pinned instant. The clock is not moved
  // between them, which is the point: two hits in the same millisecond have to
  // count as two.
  async function burst(
    options: typeof TYPING,
    count: number
  ): Promise<boolean[]> {
    const results = await Promise.all(
      Array.from({ length: count }, () => allowed(options))
    );
    return results;
  }

  test("allows up to the limit and reports the remaining budget", async () => {
    const first = await consumeRateLimitSliding(TYPING);
    expect(first.allowed).toBe(true);
    expect(first.remaining).toBe(2);
    const second = await consumeRateLimitSliding(TYPING);
    expect(second.remaining).toBe(1);
    const third = await consumeRateLimitSliding(TYPING);
    expect(third.remaining).toBe(0);
  });

  test("refuses the request past the limit, with a retry-after that points at the oldest hit", async () => {
    expect(await burst(TYPING, 3)).toEqual([true, true, true]);
    const refused = await consumeRateLimitSliding(TYPING);
    expect(refused.allowed).toBe(false);
    expect(refused.remaining).toBe(0);
    // The first hit was at the pinned clock, so its slot frees exactly one window
    // later - a whole window after the last ACCEPTED hit, not after the refusal.
    expect(refused.resetAt).toBe(CLOCK_START + 10_000);
    expect(refused.retryAfterSeconds).toBe(10);
  });

  test("refused hits are not recorded, so hammering does not extend the lockout", async () => {
    // The difference from a fixed window that matters: a client retrying every
    // 100ms against a closed bucket does not push its own release further out.
    const options = { ...TYPING, limit: 2 };
    setSystemTime(new Date(CLOCK_START + 1000));
    expect(await allowed(options)).toBe(true);
    setSystemTime(new Date(CLOCK_START + 2000));
    expect(await allowed(options)).toBe(true);
    const refusals = await burst(options, 25);
    expect(refusals.every((wasAllowed) => !wasAllowed)).toBe(true);

    // The t=1s hit frees its slot at t=11s, not at t=27s, which is where the last
    // REFUSED request would have put it if refusals were recorded.
    setSystemTime(new Date(CLOCK_START + 10_999));
    expect(await allowed(options)).toBe(false);
    setSystemTime(new Date(CLOCK_START + 11_001));
    expect(await allowed(options)).toBe(true);
    // Exactly one slot came back, not two.
    setSystemTime(new Date(CLOCK_START + 11_002));
    expect(await allowed(options)).toBe(false);
  });

  test("there is no window boundary to burst across", async () => {
    // The property a fixed window cannot provide, stated as the number a fixed
    // window would have allowed. Nineteen hits land in the last 100ms of the
    // window; a fixed counter then rolls over and hands out the whole budget
    // again, so the caller gets 39 where the stated limit is 20.
    const options = {
      bucket: "send",
      identifier: "u1",
      limit: 20,
      windowSeconds: 10,
    };
    const beforeBoundary: boolean[] = [];
    for (let index = 0; index < 19; index += 1) {
      setSystemTime(new Date(CLOCK_START + 9900 + index * 5));
      // oxlint-disable-next-line no-await-in-loop -- each hit lands at its own pinned instant, so the sequence is the thing under test
      beforeBoundary.push(await allowed(options));
    }
    expect(beforeBoundary).toEqual(Array.from({ length: 19 }, () => true));

    // Straddling the boundary buys exactly one more hit, not twenty.
    setSystemTime(new Date(CLOCK_START + 10_020));
    expect(await allowed(options)).toBe(true);
    const afterBoundary: boolean[] = [];
    for (let index = 0; index < 5; index += 1) {
      setSystemTime(new Date(CLOCK_START + 10_030 + index * 5));
      // oxlint-disable-next-line no-await-in-loop -- each hit lands at its own pinned instant
      afterBoundary.push(await allowed(options));
    }
    expect(afterBoundary).toEqual([false, false, false, false, false]);
  });

  test("budget returns one hit at a time as the window rolls forward", async () => {
    const options = { ...TYPING, limit: 2 };
    setSystemTime(new Date(CLOCK_START));
    expect(await allowed(options)).toBe(true);
    setSystemTime(new Date(CLOCK_START + 5000));
    expect(await allowed(options)).toBe(true);
    setSystemTime(new Date(CLOCK_START + 5001));
    expect(await allowed(options)).toBe(false);
    // The first hit aged out; exactly one slot came back, not two.
    setSystemTime(new Date(CLOCK_START + 10_001));
    expect(await allowed(options)).toBe(true);
    setSystemTime(new Date(CLOCK_START + 10_002));
    expect(await allowed(options)).toBe(false);
  });

  test("identifiers are independent", async () => {
    const options = { ...TYPING, limit: 1, windowSeconds: 60 };
    expect(await allowed(options)).toBe(true);
    expect(await allowed(options)).toBe(false);
    expect(await allowed({ ...options, identifier: "u2" })).toBe(true);
  });

  test("buckets are independent", async () => {
    const options = { identifier: "u1", limit: 1, windowSeconds: 60 };
    expect(await allowed({ ...options, bucket: "typing" })).toBe(true);
    expect(await allowed({ ...options, bucket: "typing" })).toBe(false);
    expect(await allowed({ ...options, bucket: "send" })).toBe(true);
  });

  test("two hits in the same millisecond are two hits", async () => {
    // The member has to be unique or ZADD collapses them into one entry and the
    // window under-counts itself. This is the test for that, and it is why the
    // helper above fires without moving the clock.
    const options = {
      bucket: "send",
      identifier: "u1",
      limit: 2,
      windowSeconds: 60,
    };
    setSystemTime(new Date(CLOCK_START));
    expect(await burst(options, 2)).toEqual([true, true]);
    expect(await allowed(options)).toBe(false);
  });

  test("fails open when redis is unavailable", async () => {
    // Same rule as every limiter in the app: a Redis outage must not take the
    // product down for real users. Cloudflare is the volumetric backstop.
    const result = await withoutRedis(() =>
      consumeRateLimitSliding({
        bucket: "send",
        identifier: "u1",
        limit: 1,
        windowSeconds: 60,
      })
    );
    expect(result.allowed).toBe(true);
    expect(result.remaining).toBe(1);
    expect(result.retryAfterSeconds).toBe(0);
  });
});
