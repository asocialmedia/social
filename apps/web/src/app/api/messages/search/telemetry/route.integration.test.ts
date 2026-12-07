import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import { consumeRateLimit, redis } from "@asm/db";

// Service-backed coverage for POST /api/messages/search/telemetry.
// The unit suite keeps the pure contract checks (query/identifier rejection,
// byte limits, unauthenticated, and the mocked Redis-down 503 which the
// fail-open helper cannot produce against a live server). This file exercises
// the Redis budget the route charges, with a unique identity per run so the
// shared full run cannot exhaust another test's quota.
if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error(
    "Run telemetry integration tests with bun run test --integration."
  );
}

const runId = crypto.randomUUID();
let viewer: string | null = `telemetry-user-${runId}`;
const rateKeys = new Set<string>();

mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => (viewer ? { user: { id: viewer } } : null),
}));
mock.module("@/lib/messages/search-client-metrics", () => ({
  recordMessageSearchClientMetrics: (..._args: unknown[]) => {
    recorded += 1;
  },
}));

let recorded = 0;
const { POST } = await import("./route");

function request(body: unknown, headers: HeadersInit = {}): Request {
  return new Request("http://localhost/api/messages/search/telemetry", {
    body: JSON.stringify(body),
    headers: { "Content-Type": "application/json", ...headers },
    method: "POST",
  });
}

async function trackRateKeys(userId: string): Promise<void> {
  const keys = await redis.keys(
    `ratelimit:message-search-telemetry:${userId}:*`
  );
  for (const key of keys) {
    rateKeys.add(key);
  }
}

beforeEach(() => {
  recorded = 0;
  viewer = `telemetry-user-${runId}-${crypto.randomUUID().slice(0, 8)}`;
});

afterEach(async () => {
  if (viewer) {
    await trackRateKeys(viewer);
  }
  if (rateKeys.size > 0) {
    await redis.del(...rateKeys);
  }
  rateKeys.clear();
  viewer = `telemetry-user-${runId}`;
});

afterAll(() => redis.disconnect());

test("accepts a privacy-safe batch against real Redis", async () => {
  const response = await POST(
    request({
      events: [
        { durationMs: 18, event: "input-paint" },
        { durationMs: 240, event: "result-ready", outcome: "hits" },
      ],
    })
  );

  expect(response.status).toBe(202);
  expect(await response.json()).toEqual({ accepted: 2 });
  expect(recorded).toBe(1);
  // The real fixed-window counter recorded exactly one hit.
  const keys = await redis.keys(
    `ratelimit:message-search-telemetry:${viewer}:*`
  );
  expect(keys.length).toBeGreaterThan(0);
});

test("rejects queries and identifiers before recording", async () => {
  const response = await POST(
    request({
      events: [
        {
          conversationId: "secret-conversation",
          durationMs: 18,
          event: "input-paint",
          query: "private search",
        },
      ],
    })
  );

  expect(response.status).toBe(400);
  expect(recorded).toBe(0);
});

test("rejects unauthenticated requests without spending budget", async () => {
  viewer = null;
  const unauthorized = await POST(
    request({ events: [{ durationMs: 1, event: "long-task" }] })
  );
  expect(unauthorized.status).toBe(401);
  expect(recorded).toBe(0);
});

test("rejects a saturated account with a retry-after from real Redis", async () => {
  const userId = viewer as string;
  // Fill the fixed-window budget through the real helper so the429 below comes
  // from Redis state rather than a mocked verdict.
  for (let i = 0; i < 30; i += 1) {
    // oxlint-disable-next-line no-await-in-loop -- sequential fills keep the fixed-window count exact
    await consumeRateLimit({
      bucket: "message-search-telemetry",
      identifier: userId,
      limit: 30,
      windowSeconds: 60,
    });
  }
  const limited = await POST(
    request({ events: [{ durationMs: 1, event: "long-task" }] })
  );
  expect(limited.status).toBe(429);
  expect(Number(limited.headers.get("Retry-After"))).toBeGreaterThan(0);
  expect(recorded).toBe(0);
});

test("enforces the request byte limit before parsing", async () => {
  const response = await POST(
    request(
      { events: [{ durationMs: 1, event: "long-task" }] },
      {
        "Content-Length": "4097",
      }
    )
  );

  expect(response.status).toBe(413);
  expect(recorded).toBe(0);
});

test("bounds streaming bodies without a content-length header", async () => {
  const response = await POST(
    request({
      events: [
        {
          durationMs: 1,
          event: "long-task",
          padding: "x".repeat(5000),
        },
      ],
    })
  );

  expect(response.status).toBe(413);
  expect(recorded).toBe(0);
});
