import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import { closePrisma, consumeRateLimit, redis } from "@asm/db";

import { disposableUsers } from "@/lib/test-support/disposable-users";

// Service-backed coverage for POST global search.
// Unit keeps the session-eviction, continuation-binding, byte-budget, and
// single-hit-too-large contracts against a fake Redis store. This file proves
// auth, capability, validation, the real fixed-window budget, and an empty-scope
// 200 against stored rows and real Redis.
if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error(
    "Run global search integration tests with bun run test --integration."
  );
}

const users = disposableUsers("Global search tests");
let viewer: string | null;
const bucket = "message-global-search";
const rateKey = (id: string) => {
  const window = Math.floor(Date.now() / 1000 / 60);
  return `ratelimit:${bucket}:${id}:${window}`;
};
const flags = {
  backfill: process.env.MESSAGE_SEARCH_BACKFILL_ENABLED,
  count: process.env.MESSAGE_SEARCH_COUNT_ENABLED,
  global: process.env.MESSAGE_SEARCH_GLOBAL_ENABLED,
  server: process.env.MESSAGE_SEARCH_SERVER_ENABLED,
};

mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => (viewer ? { user: { id: viewer } } : null),
}));
const { POST } = await import("./route");

function call(body: unknown, capability = true) {
  return POST(
    new Request("https://app.example/api/messages/search/global", {
      body: JSON.stringify(body),
      headers: {
        "Content-Type": "application/json",
        ...(capability ? { "X-Chat-Capability": "chat-lifecycle-v1" } : {}),
      },
      method: "POST",
    })
  );
}

beforeEach(async () => {
  process.env.MESSAGE_SEARCH_SERVER_ENABLED = "1";
  process.env.MESSAGE_SEARCH_GLOBAL_ENABLED = "1";
  process.env.MESSAGE_SEARCH_BACKFILL_ENABLED = "1";
  viewer = await users.create();
});

afterEach(async () => {
  if (viewer) {
    await redis.del(rateKey(viewer));
    await redis.del(`messages:global-search:v2:${viewer}`);
  }
  await users.clean();
  if (flags.backfill === undefined) {
    delete process.env.MESSAGE_SEARCH_BACKFILL_ENABLED;
  } else {
    process.env.MESSAGE_SEARCH_BACKFILL_ENABLED = flags.backfill;
  }
  if (flags.count === undefined) {
    delete process.env.MESSAGE_SEARCH_COUNT_ENABLED;
  } else {
    process.env.MESSAGE_SEARCH_COUNT_ENABLED = flags.count;
  }
  if (flags.global === undefined) {
    delete process.env.MESSAGE_SEARCH_GLOBAL_ENABLED;
  } else {
    process.env.MESSAGE_SEARCH_GLOBAL_ENABLED = flags.global;
  }
  if (flags.server === undefined) {
    delete process.env.MESSAGE_SEARCH_SERVER_ENABLED;
  } else {
    process.env.MESSAGE_SEARCH_SERVER_ENABLED = flags.server;
  }
});

afterAll(async () => {
  redis.disconnect();
  await closePrisma();
});

test("requires an authenticated current-capability request", async () => {
  viewer = null;
  const guest = await call({ query: "needle" });
  expect(guest.status).toBe(401);
  viewer = await users.create();
  const outdated = await call({ query: "needle" }, false);
  expect(outdated.status).toBe(426);
});

test("rejects short and malformed filters before opening a scope", async () => {
  const short = await call({ query: "x" });
  expect(short.status).toBe(400);
  const invalidFilter = await call({
    conversationType: "PRIVATE",
    query: "needle",
  });
  expect(invalidFilter.status).toBe(400);
});

test("returns an empty page with honest coverage on an empty scope", async () => {
  const response = await call({ query: "needle" });
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  const body = (await response.json()) as {
    coverageComplete: boolean;
    hasMore: boolean;
    hits: unknown[];
  };
  expect(body.hits).toEqual([]);
  expect(body.hasMore).toBe(false);
});

test("429s a saturated account from real Redis", async () => {
  const id = viewer as string;
  for (let i = 0; i < 30; i += 1) {
    // oxlint-disable-next-line no-await-in-loop -- sequential fills keep the fixed-window count exact
    await consumeRateLimit({
      bucket,
      identifier: id,
      limit: 30,
      windowSeconds: 60,
    });
  }
  const response = await call({ query: "needle" });
  expect(response.status).toBe(429);
});
