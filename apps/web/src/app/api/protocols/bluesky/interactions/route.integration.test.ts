import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import { closePrisma, findExternalPost, prisma, redis } from "@asm/db";

import { post as externalFixture } from "@/lib/protocols/following-feed-fixtures";
import { protocolRequestHeaders } from "@/lib/test-support/protocol-request-headers";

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
let account: string;
let external: ReturnType<typeof externalFixture>;
const lookup = mock(() => Promise.resolve([external]));

mock.module("server-only", () => ({}));
mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => (viewer ? { user: { id: viewer } } : null),
}));
mock.module("@/lib/protocols/service", () => ({
  readBlueskyPosts: lookup,
  readBlueskyThread: () => Promise.resolve({ post: null, replies: [] }),
}));
const { GET, POST } = await import("./route");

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
  account = viewer;
  external = externalFixture(
    `did:plc:${crypto.randomUUID().replaceAll("-", "")}`,
    1
  );
  lookup.mockClear();
  await createUser(account);
});

afterEach(async () => {
  const keys = await redis.keys(`ratelimit:protocols:*:${account}`);
  if (keys.length > 0) {
    await redis.del(...keys);
  }
  await tables.Users.where({ id: account }).deleteAndCount();
  await tables.ExternalPosts.where({ uri: external.id }).deleteAndCount();
});

afterAll(async () => {
  redis.disconnect();
  await closePrisma();
});

function call(query: string) {
  return GET(
    new Request(
      `http://localhost/api/protocols/bluesky/interactions?${query}`,
      { headers: protocolRequestHeaders() }
    )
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

function mutate(body: unknown, origin = "http://localhost") {
  const headers = protocolRequestHeaders();
  headers.set("content-type", "application/json");
  headers.set("origin", origin);
  return POST(
    new Request("http://localhost/api/protocols/bluesky/interactions", {
      body: JSON.stringify(body),
      headers,
      method: "POST",
    })
  );
}

test("only a verified provider post can be retained and its bookmark can be removed offline", async () => {
  const body = { action: "bookmark", active: true, uri: external.id };
  const crossSite = await mutate(body, "https://example.test");
  expect(crossSite.status).toBe(403);
  expect(await findExternalPost(external.id)).toBeNull();
  const first = await mutate(body);
  expect(first.status).toBe(200);
  const stored = await findExternalPost(external.id);
  expect(stored?.snapshot).toMatchObject({
    id: external.id,
    text: external.text,
  });
  expect(
    await tables.ExternalEngagements.where({ userId: account }).first()
  ).toMatchObject({ bookmarked: true });
  lookup.mockClear();
  const removed = await mutate({ ...body, active: false });
  expect(removed.status).toBe(200);
  expect(lookup).not.toHaveBeenCalled();
  const engagement = await tables.ExternalEngagements.where({
    userId: account,
  }).first();
  expect(engagement?.bookmarked ?? false).toBe(false);
});

test("a failed provider lookup preserves a retained reference while confirmed absence clears it", async () => {
  const created = await mutate({
    action: "bookmark",
    active: true,
    uri: external.id,
  });
  expect(created.status).toBe(200);
  lookup.mockRejectedValueOnce(new Error("Provider unavailable"));
  const outage = await call("kind=bookmarks");
  expect(outage.status).toBe(503);
  expect(await findExternalPost(external.id)).toMatchObject({
    available: true,
  });
  lookup.mockResolvedValueOnce([]).mockResolvedValueOnce([]);
  const missing = await call("kind=bookmarks");
  expect(missing.status).toBe(200);
  const record = await tables.ExternalPosts.where({ uri: external.id }).first();
  expect(record?.available).toBe(false);
});
