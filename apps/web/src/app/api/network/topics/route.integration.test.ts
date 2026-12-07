import { afterAll, beforeEach, expect, mock, test } from "bun:test";
import { createHash } from "node:crypto";

const prefix = `provider${crypto.randomUUID().slice(0, 8)}`;
const root = `Category:${prefix}`;
const tagId = crypto.randomUUID();
let viewer: string | null;
let reader: string;
let offline = false;
const requests: URL[] = [];
const rateKeys = new Set<string>();

mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => (viewer ? { user: { id: viewer } } : null),
}));

const originalFetch = globalThis.fetch;
globalThis.fetch = Object.assign(
  (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    requests.push(url);
    if (offline) {
      return Promise.resolve(new Response(null, { status: 503 }));
    }
    const params = url.searchParams;
    if (params.get("prop") === "pageprops") {
      return Promise.resolve(
        Response.json({
          query: { pages: [{ title: params.get("titles") }] },
        })
      );
    }
    if (params.get("list") === "search") {
      return Promise.resolve(
        Response.json({
          query: { search: [{ title: `${prefix} topic` }] },
        })
      );
    }
    if (params.get("list") === "categorymembers") {
      return Promise.resolve(Response.json({ query: { categorymembers: [] } }));
    }
    return Promise.resolve(Response.json({ search: [] }));
  },
  { preconnect: originalFetch.preconnect }
);
const { closePrisma, prisma, redis } = await import("@asm/db");
const { disposableUsers } = await import("@/lib/test-support/disposable-users");
const users = disposableUsers("Network topic tests");
const tables = prisma.orm.public;
const { GET } = await import("./route");

beforeEach(async () => {
  reader = await users.create();
  viewer = reader;
  requests.length = 0;
  offline = false;
  const window = Math.floor(Date.now() / 60_000);
  for (const value of [window, window + 1]) {
    rateKeys.add(`ratelimit:network-topics:${reader}:${value}`);
  }
});
afterAll(async () => {
  globalThis.fetch = originalFetch;
  try {
    const digest = createHash("sha256").update(prefix).digest("hex");
    await redis.del(
      ...rateKeys,
      `rec:topic-taxonomy:v4:search:${digest}`,
      `rec:topic-taxonomy:v4:browse:${digest}`
    );
    await users.clean();
    await tables.Tag.where({ id: tagId }).deleteAndCount();
  } finally {
    redis.disconnect();
    await closePrisma();
  }
});

function call(input: Record<string, string> = {}) {
  const url = new URL("http://localhost/api/network/topics");
  url.search = new URLSearchParams(input).toString();
  return GET(new Request(url));
}

test("autocomplete merges PostgreSQL suggestions and upstream topics, and caches the provider data", async () => {
  const localTopic = `${prefix} local`;
  const post = await tables.Posts.create({
    content: "Local topic",
    userId: reader,
  });
  await tables.Tag.create({ id: tagId, name: localTopic });
  await tables.PostToTag.create({ a: post.id, b: tagId });

  const response = await call({ q: prefix });
  expect(response.status).toBe(200);
  const first = await response.json();
  expect(first.items).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ label: localTopic }),
      expect.objectContaining({ label: `${prefix} topic` }),
    ])
  );
  expect(
    requests.some((url) => url.searchParams.get("srsearch") === prefix)
  ).toBe(true);
  expect(response.headers.get("cache-control")).toBe("private, no-store");

  const reads = requests.length;
  const cached = await call({ q: prefix });
  expect(await cached.json()).toEqual(first);
  expect(requests).toHaveLength(reads);

  const nested = await call({ parent: root });
  expect(nested.status).toBe(200);
  expect(await nested.json()).toMatchObject({ parent: root });
  expect(requests.some((url) => url.searchParams.get("cmtitle") === root)).toBe(
    true
  );
});

test("guest, malformed and throttled requests never call the provider", async () => {
  viewer = null;
  const guest = await call();
  expect(guest.status).toBe(401);
  viewer = reader;
  const malformed = await call({ q: "x".repeat(65) });
  expect(malformed.status).toBe(400);
  await Promise.all(
    [...rateKeys]
      .filter((key) => key.includes(reader))
      .map((key) => redis.set(key, "120", "EX", 65))
  );
  const throttled = await call();
  expect(throttled.status).toBe(429);
  expect(requests).toEqual([]);
});

test("provider failure stays retryable when PostgreSQL and Redis have no matching suggestions", async () => {
  offline = true;
  const response = await call({ q: `${prefix} absent` });
  expect(response.status).toBe(503);
  expect(requests).not.toHaveLength(0);
});
