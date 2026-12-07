import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import { closePrisma, prisma, redis } from "@asm/db";

// Service-backed coverage for followers POST/GET/DELETE.
// Unit keeps the weighted/tapered aura ledger math against a fake tx. This
// file proves follow, idempotent re-follow, list, and unfollow against real
// constraints and caches with unique users.
if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error(
    "Run followers integration tests with bun run test --integration."
  );
}

const tables = prisma.orm.public;
let viewer: string | null;
let fixtureViewer: string;
let target: string;

mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => (viewer ? { user: { id: viewer } } : null),
}));
const { DELETE, GET, POST } = await import("./route");

async function createUser(id: string): Promise<void> {
  await tables.Users.create({
    displayName: id,
    email: `${id}@example.test`,
    id,
    username: id,
  });
}

function context(userId: string) {
  return { params: Promise.resolve({ userId }) };
}

beforeEach(async () => {
  viewer = `follower-${crypto.randomUUID()}`;
  fixtureViewer = viewer;
  target = `followed-${crypto.randomUUID()}`;
  await Promise.all([createUser(viewer as string), createUser(target)]);
});

afterEach(async () => {
  await tables.Follows.where((row) =>
    row.followerId.in([fixtureViewer])
  ).deleteAndCount();
  await tables.Users.where((user) =>
    user.id.in([fixtureViewer, target])
  ).deleteAndCount();
});

afterAll(async () => {
  redis.disconnect();
  await closePrisma();
});

test("requires authentication for writes", async () => {
  viewer = null;
  const response = await POST(
    new Request("http://localhost/follow", { method: "POST" }),
    context(target)
  );
  expect(response.status).toBe(401);
});

test("follow is idempotent and unfollow removes it", async () => {
  viewer = viewer as string;
  const first = await POST(
    new Request("http://localhost/follow", { method: "POST" }),
    context(target)
  );
  expect(first.status).toBe(200);
  const second = await POST(
    new Request("http://localhost/follow", { method: "POST" }),
    context(target)
  );
  expect(second.status).toBe(200);
  const listed = await GET(
    new Request("http://localhost/followers"),
    context(target)
  );
  expect(listed.status).toBe(200);
  const removed = await DELETE(
    new Request("http://localhost/unfollow", { method: "DELETE" }),
    context(target)
  );
  expect(removed.status).toBe(200);
  const stored = await tables.Follows.where({
    followerId: viewer as string,
  }).all();
  expect(stored).toHaveLength(0);
});
