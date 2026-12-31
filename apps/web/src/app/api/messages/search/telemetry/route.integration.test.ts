import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import { consumeRateLimit, redis } from "@asm/db";

if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error(
    "Run telemetry integration tests with bun run test --integration."
  );
}

const runId = crypto.randomUUID();
let viewer: string | null = `telemetry-user-${runId}`;
let account: string;

mock.module("@/lib/auth/session", () => ({
  getSessionCheckFromApi: () => ({
    result: viewer ? { user: { id: viewer } } : null,
  }),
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

function rateKeys() {
  return redis.keys(`ratelimit:message-search-telemetry:${account}:*`);
}

beforeEach(() => {
  recorded = 0;
  account = `telemetry-user-${runId}-${crypto.randomUUID().slice(0, 8)}`;
  viewer = account;
});

afterEach(async () => {
  const keys = await rateKeys();
  if (keys.length > 0) {
    await redis.del(...keys);
  }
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
  const keys = await rateKeys();
  expect(keys).toHaveLength(1);
  expect(await redis.mget(...keys)).toEqual(["1"]);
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
  expect(await rateKeys()).toEqual([]);
});

test("rejects a saturated account with a retry-after from real Redis", async () => {
  // Fill the current window through the same counter the route uses.
  for (let i = 0; i < 30; i += 1) {
    // oxlint-disable-next-line no-await-in-loop -- sequential fills keep the fixed-window count exact
    await consumeRateLimit({
      bucket: "message-search-telemetry",
      identifier: account,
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

test("continues recording when Redis exceeds the limiter timeout", async () => {
  const probe = redis.duplicate({ commandTimeout: 5000 });
  await redis.client("PAUSE", 3500, "ALL");
  try {
    const started = performance.now();
    const response = await POST(
      request({ events: [{ durationMs: 1, event: "long-task" }] })
    );
    expect(performance.now() - started).toBeGreaterThan(2500);
    expect(response.status).toBe(202);
    expect(await response.json()).toEqual({ accepted: 1 });
    expect(recorded).toBe(1);
  } finally {
    try {
      await probe.ping();
    } finally {
      probe.disconnect();
    }
  }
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
