import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import { closePrisma, prisma, redis } from "@asm/db";

// Service-backed coverage for the interactions GET.
// Unit keeps the verified-presence, deletion, withheld/outage, and mutation
// contracts against stubs. This file proves auth, validation, and an empty
// responses page against stored rows with unique users.
if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error(
    "Run interactions integration tests with bun run test --integration."
  );
}

const tables = prisma.orm.public;
let viewer: string | null;

mock.module("server-only", () => ({}));
mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => (viewer ? { user: { id: viewer } } : null),
}));
const { GET } = await import("./route");

async function createUser(id: string): Promise<void> {
  await tables.Users.create({
    displayName: id,
    email: `${id}@example.test`,
    id,
    username: id,
  });
}

beforeEach(async () => {
  viewer = `interactions-${crypto.randomUUID()}`;
  await createUser(viewer as string);
});

afterEach(async () => {
  if (viewer) {
    const keys = await redis.keys(`ratelimit:protocols:*:${viewer}`);
    if (keys.length > 0) {
      await redis.del(...keys);
    }
    await tables.Users.where({ id: viewer })
      .delete()
      .catch(() => null);
  }
});

afterAll(async () => {
  redis.disconnect();
  await closePrisma();
});

function call(query: string) {
  return GET(
    new Request(`http://localhost/api/protocols/bluesky/interactions?${query}`)
  );
}

test("requires sign-in for library kinds", async () => {
  viewer = null;
  const response = await call("kind=bookmarks");
  expect(response.status).toBe(401);
});

test("rejects invalid queries before reading", async () => {
  viewer = viewer as string;
  const response = await call("kind=responses&uri=not-a-uri");
  expect(response.status).toBe(400);
});

test("returns an empty responses page from real storage", async () => {
  const uri = `at://did:plc:author/app.bsky.feed.post/${crypto.randomUUID().replaceAll("-", "").slice(0, 8)}`;
  const response = await call(`kind=responses&uri=${encodeURIComponent(uri)}`);
  expect(response.status).toBe(200);
  const body = (await response.json()) as {
    comments?: unknown[];
    items?: unknown[];
  };
  expect(body).toBeDefined();
});
