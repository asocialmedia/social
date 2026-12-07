import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import { closePrisma, consumeRateLimit, prisma, redis } from "@asm/db";

// Service-backed coverage for POST recommendation events.
// Unit keeps validation, dedupe-key shape, impression split, and retry paths
// against doubles. This file proves auth, stale-post filtering, real upsert
// persistence, and the real fixed-window budget against disposable services.
if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error(
    "Run recommendation events integration tests with bun run test --integration."
  );
}

const tables = prisma.orm.public;
let viewer: string | null;
let fixtureViewer: string;
let postId: string;
const bucket = "recommendation-events";
const rateKey = (id: string) => {
  const window = Math.floor(Date.now() / 1000 / 60);
  return `ratelimit:${bucket}:user:${id}:${window}`;
};

mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => (viewer ? { user: { id: viewer } } : null),
}));
const { POST } = await import("./route");

async function createUser(id: string): Promise<void> {
  await tables.Users.create({
    displayName: id,
    email: `${id}@example.test`,
    id,
    username: id,
  });
}

function call(body: unknown) {
  return POST(
    new Request("http://localhost/api/recommendations/events", {
      body: JSON.stringify(body),
      headers: { "Content-Type": "application/json" },
      method: "POST",
    })
  );
}

beforeEach(async () => {
  viewer = `events-${crypto.randomUUID()}`;
  fixtureViewer = viewer;
  await createUser(viewer);
  const post = await tables.Posts.create({ content: "Ranked", userId: viewer });
  postId = post.id;
});

afterEach(async () => {
  await redis.del(rateKey(fixtureViewer));
  await tables.RecommendationEvents.where((row) =>
    row.userId.in([fixtureViewer])
  ).deleteAndCount();
  await tables.Posts.where({ id: postId }).deleteAndCount();
  await tables.Users.where((user) =>
    user.id.in([fixtureViewer])
  ).deleteAndCount();
});

afterAll(async () => {
  redis.disconnect();
  await closePrisma();
});

test("requires an authenticated viewer", async () => {
  viewer = null;
  const response = await call({ events: [] });
  expect(response.status).toBe(401);
});

test("persists an impression via real upsert and dedupes repeats", async () => {
  viewer = viewer as string;
  const body = { events: [{ eventType: "IMPRESSION", postId }] };
  const first = await call(body);
  expect(first.status).toBe(200);
  expect(await first.json()).toEqual({ accepted: 1 });
  const second = await call(body);
  expect(await second.json()).toEqual({ accepted: 1 });
  const stored = await tables.RecommendationEvents.where({
    userId: viewer,
  }).all();
  expect(stored).toHaveLength(1);
});

test("drops events for deleted posts without failing the batch", async () => {
  const response = await call({
    events: [{ eventType: "IMPRESSION", postId: crypto.randomUUID() }],
  });
  expect(await response.json()).toEqual({ accepted: 0 });
});

test("429s a saturated account from real Redis", async () => {
  const id = viewer as string;
  for (let i = 0; i < 120; i += 1) {
    // oxlint-disable-next-line no-await-in-loop -- sequential fills keep the fixed-window count exact
    await consumeRateLimit({
      bucket,
      identifier: `user:${id}`,
      limit: 120,
      windowSeconds: 60,
    });
  }
  const response = await call({
    events: [{ eventType: "IMPRESSION", postId }],
  });
  expect(response.status).toBe(429);
});
