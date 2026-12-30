import { afterAll, afterEach, expect, mock, test } from "bun:test";

import { messageActivityChannel, publishMessageActivity, redis } from "@asm/db";

import {
  DEN_ACTIVITY_STREAM_RATE_LIMIT,
  DEN_STREAM_RATE_LIMIT,
} from "@/lib/messages/den-rate-limit";

const rule = DEN_ACTIVITY_STREAM_RATE_LIMIT;
const firstUser = crypto.randomUUID();
const secondUser = crypto.randomUUID();
let viewer: string | null = firstUser;
const rateKey = (id: string) => `ratelimit:${rule.bucket}:${id}:sliding`;

if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error(
    "Run the activity stream tests with bun run test --integration."
  );
}

mock.module("@/lib/auth/session", () => ({
  getSessionCheckFromApi: () => ({
    result: viewer ? { user: { id: viewer } } : null,
  }),
}));
const { GET } = await import("./route");

afterEach(async () => {
  await redis.del(rateKey(firstUser), rateKey(secondUser));
  viewer = firstUser;
});
afterAll(() => redis.disconnect());

function open() {
  const controller = new AbortController();
  const result = GET(
    new Request("http://localhost/api/messages/events", {
      signal: controller.signal,
    })
  );
  return { controller, result };
}

async function subscriberCount(userId: string) {
  const channel = messageActivityChannel(userId);
  const counts = await redis.pubsub("NUMSUB", channel);
  return Number(counts[1]);
}

test("requires authentication without subscribing", async () => {
  viewer = null;
  const { result } = open();
  const response = await result;
  expect(response.status).toBe(401);
  expect(await subscriberCount(firstUser)).toBe(0);
});

test("streams only the caller's valid Redis activity and unsubscribes on abort", async () => {
  const { result, controller } = open();
  const response = await result;
  expect(response.headers.get("content-type")).toBe("text/event-stream");
  expect(response.headers.get("cache-control")).toBe("no-cache, no-transform");
  const stream = response.body?.getReader();
  if (!stream) {
    throw new Error("Expected an activity stream response");
  }
  const decoder = new TextDecoder();
  try {
    const connected = await stream.read();
    expect(decoder.decode(connected.value)).toContain("event: connected");
    expect(await subscriberCount(firstUser)).toBe(1);
    expect(await subscriberCount(secondUser)).toBe(0);
    expect(await redis.zcard(rateKey(firstUser))).toBe(1);
    const event = {
      conversationId: crypto.randomUUID(),
      kind: "message.created" as const,
    };
    await publishMessageActivity(secondUser, event);
    await redis.publish(messageActivityChannel(firstUser), "{bad json");
    await publishMessageActivity(firstUser, event);
    const received = await stream.read();
    expect(decoder.decode(received.value)).toBe(
      `event: message-activity\ndata: ${JSON.stringify(event)}\n\n`
    );
    controller.abort();
    const closed = await stream.read();
    expect(closed.done).toBe(true);
    expect(await subscriberCount(firstUser)).toBe(0);
  } finally {
    await stream.cancel();
  }
});

test("rejects a saturated account before subscribing and keeps the other account's quota separate", async () => {
  const now = Date.now();
  await redis.zadd(
    rateKey(firstUser),
    ...Array.from({ length: rule.limit }, (_, index) => [
      now,
      `seed-${index}`,
    ]).flat()
  );
  const denied = await open().result;
  expect(denied.status).toBe(429);
  expect(Number(denied.headers.get("retry-after"))).toBeGreaterThan(0);
  expect(denied.headers.get("content-type")).not.toBe("text/event-stream");
  expect(await subscriberCount(firstUser)).toBe(0);
  viewer = secondUser;
  const accepted = await open().result;
  const stream = accepted.body?.getReader();
  if (!stream) {
    throw new Error("Expected a stream for the second account");
  }
  try {
    await stream.read();
    expect(await redis.zcard(rateKey(secondUser))).toBe(1);
  } finally {
    await stream.cancel();
  }
  expect(rule.bucket).not.toBe(DEN_STREAM_RATE_LIMIT.bucket);
  expect(rule.windowSeconds).toBe(60);
  expect(rule.limit).toBeGreaterThanOrEqual(10);
});
