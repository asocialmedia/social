import { afterAll, expect, test } from "bun:test";

import { redis } from "@asm/db";

import { checkRateLimit } from "./rate-limiter";

if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error("Run rate limit tests with bun run test --integration.");
}

afterAll(() => redis.disconnect());

test("Hacker News counts simultaneous misses separately and isolates reader and upstream budgets", async () => {
  const id = crypto.randomUUID();
  const keys = ["viewer", "upstream"].map(
    (scope) => `ratelimit:hn:v2:${scope}:${id}`
  );
  try {
    const requests = await Promise.all(
      Array.from({ length: 50 }, () => checkRateLimit(id))
    );
    expect(requests.filter(Boolean)).toHaveLength(30);
    expect(await checkRateLimit(id, "upstream")).toBe(true);
    expect(await redis.pttl(keys[0])).toBeGreaterThan(0);
  } finally {
    await redis.del(...keys);
  }
});
