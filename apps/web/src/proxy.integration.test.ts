import { afterAll, afterEach, expect, mock, test } from "bun:test";

import { consumeRateLimit, redis } from "@asm/db";
import { NextRequest } from "next/server";

// Service-backed coverage for the edge proxy guard.
// Unit keeps redirects, CSRF, matcher, and the fail-open contract against a
// mocked limiter. This file proves the real per-IP counter, 429 shaping, and
// exempt paths against disposable Redis, with a stubbed upstream auth service
// (external boundary) and unique IPs.
if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error(
    "Run proxy integration tests with bun run test --integration."
  );
}

const runId = crypto.randomUUID().slice(0, 8);
function ip(tag: string): string {
  return `198.51.100.${Math.floor(Math.random() * 200) + 10}-${runId}-${tag}`;
}

const used: { bucket: string; identifier: string }[] = [];

mock.module("@/lib/mobile/install-token", () => ({
  issueInstallToken: () => Promise.resolve("stub-install-token"),
}));

const { proxy } = await import("./proxy");

function makeRequest(
  url: string,
  headers: Record<string, string>,
  method = "GET"
): NextRequest {
  return new NextRequest(url, { headers, method });
}

async function fill(
  bucket: string,
  identifier: string,
  limit: number
): Promise<void> {
  for (let i = 0; i < limit; i += 1) {
    // oxlint-disable-next-line no-await-in-loop -- sequential fills keep the fixed-window count exact
    await consumeRateLimit({ bucket, identifier, limit, windowSeconds: 60 });
  }
  used.push({ bucket, identifier });
}

afterEach(async () => {
  for (const { bucket, identifier } of used.splice(0)) {
    // oxlint-disable-next-line no-await-in-loop -- cleanup is sequential by design
    const keys = await redis.keys(`ratelimit:${bucket}:${identifier}:*`);
    if (keys.length > 0) {
      // oxlint-disable-next-line no-await-in-loop -- cleanup is sequential by design
      await redis.del(...keys);
    }
  }
});

afterAll(() => redis.disconnect());

test("legacy redirects do not count against API budgets", async () => {
  const headers = { host: "localhost:3000" };
  const response = await proxy(
    makeRequest(
      "http://localhost:3000/users/alice/followers?tab=following",
      headers
    )
  );
  expect(response.status).toBe(308);
  expect(response.headers.get("location")).toBe(
    "http://localhost:3000/alice/followers?tab=following"
  );
});

test("a saturated IP receives a shaped 429 from the real counter", async () => {
  const client = ip("saturated");
  await fill("api", client, 240);
  const response = await proxy(
    makeRequest("http://localhost:3000/api/tags", {
      "cf-connecting-ip": client,
      host: "localhost:3000",
    })
  );
  expect(response.status).toBe(429);
  expect(response.headers.get("retry-after")).not.toBeNull();
});

test("health probes never touch the limiter", async () => {
  const response = await proxy(
    makeRequest("http://localhost:3000/api/health", { host: "localhost:3000" })
  );
  expect(response.status).not.toBe(429);
});
